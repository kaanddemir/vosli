import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { newId } from '../src/core/id';
import { applyGrade } from '../src/core/scheduling/fsrs';
import { MigrationFailedError, NewerSchemaError, openDatabase, type AppDatabase } from '../src/data/db';
import { getWord, getCollectionWithWords, listWords, listCollectionsOfWord, listCollectionSummaries, recordPracticeAttempt } from '../src/data/repository';
import { loadPracticeData } from '../src/data/practice';
import { DB_NAME, MIGRATIONS, SCHEMA_VERSION, type Migration } from '../src/data/schema';
import { saveReview } from '../src/data/smartReview';
import { deleteWord } from '../src/data/words';
import { makeCard, makeFsrs, makeWord, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

const apfel = makeWord(uuid('w-apfel'), 'Apfel', 'der', 'elma');
const answer = { word: apfel, track: 'to_meaning' as const, expected: makeFsrs(T0), result: 'correct' as const, correct: true, hinted: false, at: T0, retry: false };
async function withCard(db: AppDatabase): Promise<void> {
  await db.words.add(apfel);
  await db.cards.add(makeCard(uuid('w-apfel')));
}

describe('schema', () => {
  it('has these tables, keys and indexes', async () => {
    const db = await fresh();
    expect(db.verno).toBe(1);
    const described = db.tables.map(({ name, schema }) => [name, schema.primKey.name, ...schema.indexes.map((index) => index.src)]);
    expect(Object.fromEntries(described.map(([name, ...keys]) => [name, keys]))).toEqual({
      words: ['id', '&[language+identityKey]', 'language', 'updatedAt'],
      cards: ['[wordId+track]'],
      reviewLogs: ['id', 'wordId', 'at'],
      collections: ['id', 'kind', 'position'],
      collectionMembers: ['[collectionId+wordId]', 'wordId'],
      sources: ['id', '&[language+fileHash]'],
      importRows: ['[sourceId+page+rowIndex+wordId]', 'wordId'],
      meta: ['key'],
      sync: ['key'],
    });
  });

  it('never opens, changes or deletes a database an earlier version left', async () => {
    for (const name of ['vosli', 'vosli-library']) {
      const old = new Dexie(name);
      old.version(1).stores({ words: '&id', groups: '&id' });
      await old.table('words').add({ id: 'kept' });
      old.close();
    }
    const db = await openDatabase();
    open.push(db);
    expect(db.name).toBe(DB_NAME);
    expect(await db.words.count()).toBe(0);
    for (const name of ['vosli', 'vosli-library']) {
      const old = await new Dexie(name).open();
      expect([old.verno, old.tables.map((table) => table.name).sort(), await old.table('words').toArray()]).toEqual([1, ['groups', 'words'], [{ id: 'kept' }]]);
      old.close();
    }
  });

  it('enforces one record per identity', async () => {
    const db = await fresh();
    await db.words.add(makeWord('a', 'Apfel', 'der', 'elma'));
    await expect(db.words.add(makeWord('b', 'Apfel', 'der', 'elma'))).rejects.toMatchObject({ name: 'ConstraintError' });
  });

  it('stores morgen and der Morgen as separate words', async () => {
    const db = await fresh();
    await db.words.bulkAdd([makeWord('a', 'morgen', null, 'yarın'), makeWord('b', 'Morgen', 'der', 'sabah')]);
    expect(await db.words.count()).toBe(2);
  });

  it('allows one card per word and track', async () => {
    const db = await fresh();
    await db.cards.add(makeCard('a', 'to_meaning'));
    await db.cards.add(makeCard('a', 'to_word'));
    await expect(db.cards.add(makeCard('a', 'to_meaning'))).rejects.toMatchObject({ name: 'ConstraintError' });
  });

  it('keeps a word in several collections as one record', async () => {
    const db = await fresh();
    await seedLibrary(db);
    expect(await db.collectionMembers.where('wordId').equals(uuid('w-apfel')).count()).toBe(2);
    expect(await db.words.where('[language+identityKey]').equals(['de', 'Apfel|der']).count()).toBe(1);
  });
});

describe('ids', () => {
  it('are random UUIDs, never twice the same', () => {
    const ids = Array.from({ length: 5000 }, newId);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keep the answers of two open tabs apart, and refuse one answer twice', async () => {
    const name = uniqueDbName();
    const tabs = [await openDatabase({ name }), await openDatabase({ name })];
    open.push(...tabs);
    await tabs[0]!.words.add(apfel);
    await Promise.all(tabs.flatMap((db) => Array.from({ length: 20 }, (_, i) => recordPracticeAttempt(db, { wordId: uuid('w-apfel'), track: 'to_meaning', at: T0 + i, result: 'wrong' }))));
    const logs = await tabs[0]!.reviewLogs.toArray();
    expect(new Set(logs.map((log) => log.id)).size).toBe(40);
    await expect(tabs[1]!.reviewLogs.add(logs[0]!)).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await tabs[1]!.reviewLogs.count()).toBe(40);
  });
});

describe('the order of answers', () => {
  it('is the order in time, whatever their ids and whenever they were stored, and always the same', async () => {
    const log = (id: string, at: number, result: 'correct' | 'wrong') => ({ id, mode: 'practice' as const, wordId: uuid('w-apfel'), track: 'to_meaning' as const, at, result });
    const logs = [log('f', T0 + 1, 'wrong'), log('b', T0 + 3, 'correct'), log('d', T0 + 2, 'correct'), log('a', T0 + 3, 'correct'), log('c', T0 + 4, 'correct')];
    for (const stored of [logs, [...logs].reverse()]) {
      const db = await fresh();
      await db.words.add(apfel);
      await db.reviewLogs.bulkAdd(stored);
      const { history, difficult } = await loadPracticeData(db, null, 'de');
      expect(history.map((entry) => entry.id)).toEqual(['f', 'd', 'a', 'b', 'c']);
      // One miss, long made good. Read by id it would come last, and call the word difficult.
      expect([...difficult]).toEqual([]);
    }
  });
});

describe('atomic writes', () => {
  it('saves the schedule and its log together, saying the same moment and day', async () => {
    const db = await fresh();
    await withCard(db);
    const next = await applyGrade(makeFsrs(T0), 'good', T0);
    expect(await saveReview(db, answer)).toEqual({ status: 'saved', next });
    const card = await db.cards.get([uuid('w-apfel'), 'to_meaning']);
    expect(card?.fsrs).toEqual(next);
    expect(card?.fsrs.dueAt).toBe(next.dueAt);
    const [log] = await db.reviewLogs.toArray();
    expect(log).toMatchObject({ mode: 'scheduled', grade: 'good', wasNew: true, at: next.lastReviewAt, day: next.lastReviewDay });
  });

  it('rolls back the card when writing the log fails', async () => {
    const db = await fresh();
    await withCard(db);
    const failing = () => {
      throw new Error('log write failed');
    };
    db.reviewLogs.hook('creating', failing);
    await expect(saveReview(db, answer)).rejects.toThrow('log write failed');
    db.reviewLogs.hook('creating').unsubscribe(failing);
    expect((await db.cards.get([uuid('w-apfel'), 'to_meaning']))?.fsrs.dueAt).toBe(T0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('rolls back the log when writing the card fails', async () => {
    const db = await fresh();
    await withCard(db);
    const failing = () => {
      throw new Error('card write failed');
    };
    db.cards.hook('creating', failing);
    db.cards.hook('updating', failing);
    await expect(saveReview(db, answer)).rejects.toThrow('card write failed');
    db.cards.hook('creating').unsubscribe(failing);
    db.cards.hook('updating').unsubscribe(failing);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('refuses an answer for a card that does not exist', async () => {
    const db = await fresh();
    await db.words.add(apfel);
    expect(await saveReview(db, answer)).toEqual({ status: 'conflict' });
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('adds nothing when one row of a bulk write fails', async () => {
    const db = await fresh();
    await db.words.add(makeWord('a', 'Apfel', 'der', 'elma'));
    await expect(
      db.transaction('rw', db.words, async () => {
        await db.words.bulkAdd([makeWord('b', 'Buch', 'das', 'kitap'), makeWord('c', 'Apfel', 'der', 'elma')]);
      }),
    ).rejects.toBeTruthy();
    expect(await db.words.count()).toBe(1);
  });
});

describe('Free Practice isolation', () => {
  it('logs an attempt and changes no scheduled state', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await db.cards.toArray();
    await recordPracticeAttempt(db, { wordId: uuid('w-apfel'), track: 'to_meaning', at: T0 + 5, result: 'wrong', hinted: true });
    expect(await db.cards.toArray()).toEqual(before);
    const last = await db.reviewLogs.orderBy('at').last();
    expect(last).toMatchObject({ mode: 'practice', result: 'wrong', hinted: true });
    expect(last).not.toHaveProperty('grade');
    expect(last).not.toHaveProperty('day');
  });

  it('works for a word with no card and does not create one', async () => {
    const db = await fresh();
    await recordPracticeAttempt(db, { wordId: 'new-word', track: 'to_word', at: T0, result: 'wrong' });
    expect(await db.cards.count()).toBe(0);
  });
});

describe('schema safety', () => {
  // Versions after the app's own, so these tests keep describing the next upgrade whatever the current one is.
  const next: Migration = {
    version: SCHEMA_VERSION + 1,
    stores: { notes: '&id' },
    upgrade: (tx) =>
      tx
        .table('words')
        .toCollection()
        .modify((word: Record<string, unknown>) => {
          word.migrated = true;
        }) as unknown as Promise<void>,
  };
  const failing: Migration = {
    version: SCHEMA_VERSION + 2,
    stores: { extra: '&id' },
    upgrade: async (tx) => {
      await tx
        .table('words')
        .toCollection()
        .modify((word: Record<string, unknown>) => {
          word.damaged = true;
        });
      throw new Error('migration bug');
    },
  };

  it('upgrades in place and keeps data', async () => {
    const name = uniqueDbName();
    const db1 = await openDatabase({ name });
    await db1.words.add(makeWord('a', 'Fuß', 'der', 'ayak'));
    db1.close();
    const db2 = await openDatabase({ name, migrations: [...MIGRATIONS, next] });
    expect(await db2.words.get('a')).toMatchObject({ term: 'Fuß', migrated: true });
    db2.close();
  });

  it('rolls a failed migration back and reports it', async () => {
    const name = uniqueDbName();
    const db1 = await openDatabase({ name, migrations: [...MIGRATIONS, next] });
    await db1.words.add(makeWord('a', 'Fuß', 'der', 'ayak'));
    db1.close();
    await expect(openDatabase({ name, migrations: [...MIGRATIONS, next, failing] })).rejects.toBeInstanceOf(MigrationFailedError);
    const db2 = await openDatabase({ name, migrations: [...MIGRATIONS, next] });
    const word = await db2.words.get('a');
    expect(word?.term).toBe('Fuß');
    expect(word).not.toHaveProperty('damaged');
    db2.close();
  });

  it('refuses a database from a newer app version and leaves it unchanged', async () => {
    const name = uniqueDbName();
    const newer = await openDatabase({ name, migrations: [...MIGRATIONS, next] });
    await newer.words.add(makeWord('a', 'Fuß', 'der', 'ayak'));
    newer.close();

    const error = await openDatabase({ name }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NewerSchemaError);
    expect(error).toMatchObject({ storedVersion: SCHEMA_VERSION + 1, appVersion: SCHEMA_VERSION });

    const again = await openDatabase({ name, migrations: [...MIGRATIONS, next] });
    expect(again.verno).toBe(SCHEMA_VERSION + 1);
    expect(await again.words.count()).toBe(1);
    again.close();
  });

  it('closes and notifies an open connection when another tab upgrades', async () => {
    const name = uniqueDbName();
    let closed = false;
    const first = await openDatabase({ name, onClosedByUpgrade: () => (closed = true) });
    const second = await openDatabase({ name, migrations: [...MIGRATIONS, next] });
    expect(closed).toBe(true);
    expect(first.isOpen()).toBe(false);
    second.close();
  });

  it('uses Dexie version numbering the check depends on', async () => {
    const name = uniqueDbName();
    const db = await openDatabase({ name });
    expect(db.backendDB().version).toBe(SCHEMA_VERSION * 10);
    db.close();
    await Dexie.delete(name);
  });
});

describe('reading the library for the interface', () => {
  it('lists words alphabetically, without a deleted one', async () => {
    const db = await openDatabase({ name: uniqueDbName() });
    await seedLibrary(db);
    await deleteWord(db, uuid('w-spinat'));
    expect((await listWords(db, 'de')).map((w) => w.id)).toEqual([uuid('w-apfel'), uuid('w-fuss'), uuid('w-morgen'), uuid('w-morgen-noun')]);
    expect(await getWord(db, uuid('w-spinat'), 'de')).toBeNull();
    expect((await getWord(db, uuid('w-apfel'), 'de'))?.term).toBe('Apfel');
    db.close();
  });

  it('counts and opens collections without deleted words', async () => {
    const db = await openDatabase({ name: uniqueDbName() });
    await seedLibrary(db);
    await db.collectionMembers.add({ collectionId: uuid('g-custom'), wordId: uuid('w-spinat'), addedAt: T0 });
    await deleteWord(db, uuid('w-spinat'));
    expect((await listCollectionSummaries(db, 'de')).map((s) => [s.collection.id, s.wordCount])).toEqual([[uuid('g-pdf'), 1], [uuid('g-custom'), 1]]);
    expect((await getCollectionWithWords(db, uuid('g-custom'), 'de'))?.words.map((w) => w.id)).toEqual([uuid('w-apfel')]);
    expect(await getCollectionWithWords(db, 'missing', 'de')).toBeNull();
    expect((await listCollectionsOfWord(db, uuid('w-apfel'))).map((g) => g.id)).toEqual([uuid('g-pdf'), uuid('g-custom')]);
    db.close();
  });
});
