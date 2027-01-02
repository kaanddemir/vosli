import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGermanValidator } from '../src/core/languages/de/validation';
import { dismissalKey } from '../src/core/issues';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { addDismissals } from '../src/data/dismissals';
import { loadPracticeData } from '../src/data/practice';
import { recordPracticeAttempt } from '../src/data/repository';
import { deleteWord } from '../src/data/words';
import { realDictionary } from './support/dictionary';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

let db: AppDatabase;
beforeEach(async () => {
  db = await openDatabase({ name: uniqueDbName() });
  await seedLibrary(db);
});
afterEach(() => db.close());

const attempt = { wordId: uuid('w-apfel'), track: 'to_word' as const, at: T0 + 10, result: 'correct' as const };

describe('practice history', () => {
  it('saves first attempts and retries apart, in the existing table, with no scheduling fields', async () => {
    await recordPracticeAttempt(db, attempt);
    await recordPracticeAttempt(db, { ...attempt, at: T0 + 20, retry: true, hinted: true });
    const logs = (await db.reviewLogs.orderBy('at').toArray()).slice(-2);
    expect(logs[0]).toMatchObject({ mode: 'practice' });
    expect(logs[0]).not.toHaveProperty('retry');
    expect(logs[1]).toMatchObject({ mode: 'practice', retry: true, hinted: true });
    for (const log of logs) {
      expect(log).not.toHaveProperty('grade');
      expect(log).not.toHaveProperty('day');
      expect(log).not.toHaveProperty('wasNew');
    }
  });

  it('leaves every card, word and membership exactly as it was', async () => {
    const before = await createBackup(db, T0);
    for (let i = 0; i < 25; i++) await recordPracticeAttempt(db, { ...attempt, wordId: uuid('w-fuss'), at: T0 + i, result: i % 2 ? 'wrong' : 'correct', ...(i % 3 === 0 ? { hinted: true } : {}), ...(i % 2 ? { retry: true } : {}) });
    const after = await createBackup(db, T0);
    for (const table of ['cards', 'words', 'collections', 'collectionMembers', 'sources', 'importRows'] as const) expect(after.tables[table]).toEqual(before.tables[table]);
    expect(after.tables.reviewLogs).toHaveLength(before.tables.reviewLogs.length + 25);
  });

  it('new fields pass a backup and restore unchanged', async () => {
    await recordPracticeAttempt(db, { ...attempt, retry: true });
    const parsed = parseBackup(await exportBackupText(db, T0));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const target = await openDatabase({ name: uniqueDbName() });
    await restoreBackup(target, parsed.backup);
    expect((await target.reviewLogs.orderBy('at').toArray()).at(-1)).toMatchObject({ mode: 'practice', retry: true });
    target.close();
  });

  it('refuses a damaged retry', async () => {
    const backup = await createBackup(db, T0);
    Object.assign(backup.tables.reviewLogs.find((row) => row.mode === 'practice')!, { retry: 'yes' });
    expect(parseBackup(JSON.stringify(backup)).ok).toBe(false);
  });
});

describe('practice data', () => {
  it('holds active words only, and difficulty comes from the history', async () => {
    await recordPracticeAttempt(db, { ...attempt, wordId: uuid('w-fuss'), result: 'wrong' });
    await deleteWord(db, uuid('w-spinat'));
    const data = await loadPracticeData(db, null, 'de');
    expect(data.words.map((word) => word.id)).not.toContain(uuid('w-spinat'));
    expect(data.difficult.has(uuid('w-fuss'))).toBe(true);
  });

  it('without a dictionary nothing is flagged and nothing is held back', async () => {
    const data = await loadPracticeData(db, null, 'de');
    expect(data.flagged.size).toBe(0);
  });

  describe('with the real dictionary', () => {
    const validate = () => createGermanValidator(realDictionary());
    const add = async () => {
      await db.words.bulkAdd([makeWord(uuid('w-automat'), 'Geldautomat', 'das', 'bankamatik'), makeWord(uuid('w-hund'), 'Hund', 'der', 'köpek'), makeWord(uuid('w-yok'), 'Xyzzyquark', 'der', 'yok'), makeWord(uuid('w-lampe'), 'Lampe', null, 'lamba')]);
    };

    it('flags a real article mismatch, and a word it does not know or one missing an article stays usable', async () => {
      await add();
      const { flagged } = await loadPracticeData(db, validate(), 'de');
      expect(flagged.get(uuid('w-automat'))?.map((item) => item.code)).toEqual(['article_wrong']);
      for (const id of [uuid('w-hund'), uuid('w-yok'), uuid('w-lampe')]) expect(flagged.has(id)).toBe(false);
    });

    it('respects a warning the person already accepted', async () => {
      await add();
      await addDismissals(db, [dismissalKey('article_wrong', 'Geldautomat', 'das', 'de')]);
      const { flagged } = await loadPracticeData(db, validate(), 'de');
      expect(flagged.has(uuid('w-automat'))).toBe(false);
    });

    it('never changes the word it flagged', async () => {
      await add();
      const before = await db.words.get(uuid('w-automat'));
      await loadPracticeData(db, validate(), 'de');
      expect(await db.words.get(uuid('w-automat'))).toEqual(before);
    });
  });
});
