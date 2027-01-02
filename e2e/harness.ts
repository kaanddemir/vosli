// Runs the data layer against the browser's real IndexedDB. Served by the dev server only.
import { applyGrade, createFsrsState } from '../src/core/scheduling/fsrs';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { MigrationFailedError, NewerSchemaError, openDatabase } from '../src/data/db';
import { blankDraft } from '../src/core/importReview';
import { deleteCollections } from '../src/data/collections';
import { commitImport } from '../src/data/importCommit';
import { listWords, recordPracticeAttempt } from '../src/data/repository';
import { addWord, deleteWord, updateWord } from '../src/data/words';
import { MIGRATIONS, SCHEMA_VERSION, type Migration } from '../src/data/schema';
import { saveReview } from '../src/data/smartReview';
import { makeCard, makeFsrs, makeWord, T0 } from '../tests/support/fixtures';
import { uuid } from '../tests/support/ids';
import { seedLibrary } from '../tests/support/seed';
import { act, randomOf } from '../tests/support/syncDevices';
import { devicesOf, expectAgreement, settleAll } from '../tests/support/syncPair';

const name = (label: string) => `harness-${label}-${crypto.randomUUID()}`;
const DAY = 86_400_000;
/** The version after the app's own, so these keep describing the next upgrade whatever the current one is. */
const next: Migration = { version: SCHEMA_VERSION + 1, stores: { notes: '&id' } };

const tests: Record<string, () => Promise<unknown>> = {
  async atomicAnswer() {
    const db = await openDatabase({ name: name('atomic') });
    const word = makeWord('w', 'Apfel', 'der', 'elma');
    await db.words.add(word);
    await db.cards.add(makeCard('w'));
    const failing = () => {
      throw new Error('boom');
    };
    db.reviewLogs.hook('creating', failing);
    const rejected = await saveReview(db, { word, track: 'to_meaning', expected: makeFsrs(T0), result: 'correct', correct: true, hinted: false, at: T0, retry: false }).then(() => false, () => true);
    db.reviewLogs.hook('creating').unsubscribe(failing);
    const result = { rejected, due: (await db.cards.get(['w', 'to_meaning']))?.fsrs.dueAt === T0, logs: await db.reviewLogs.count() };
    db.close();
    return result;
  },
  async reviewSavedOnceAcrossTabs() {
    const n = name('tabs');
    const first = await openDatabase({ name: n });
    const second = await openDatabase({ name: n });
    const word = makeWord('w', 'Apfel', 'der', 'elma');
    await first.words.add(word);
    const answer = { word, track: 'to_meaning' as const, expected: null, result: 'correct' as const, correct: true, hinted: false, at: T0, retry: false };
    const results = await Promise.all([saveReview(first, answer), saveReview(second, answer), saveReview(first, answer)]);
    const result = { saved: results.filter((entry) => entry.status === 'saved').length, logs: await first.reviewLogs.count(), state: (await first.cards.get(['w', 'to_meaning']))?.fsrs.state };
    first.close();
    second.close();
    return result;
  },
  async importSavedOnceAcrossTabs() {
    const n = name('imports');
    const tabs = [await openDatabase({ name: n }), await openDatabase({ name: n })];
    const drafts = [blankDraft('1', 0, { term: 'Birne', article: 'die', meaning: 'armut' }), blankDraft('2', 1, { term: 'Apfel', article: 'der', meaning: 'elma', edited: true, extracted: { term: 'Apfe1', article: 'der', meaning: 'elma' } })];
    const summaries = await Promise.all(tabs.map((db) => commitImport(db, { source: { language: 'de', fileName: 'a.pdf', fileHash: 'h' }, drafts, target: { kind: 'none' }, collections: { pdfName: 'a' } }, T0)));
    const [db] = tabs;
    const rows = await db!.importRows.toArray();
    const result = { created: summaries.map((summary) => summary.created).sort(), words: await db!.words.count(), sources: await db!.sources.count(), collections: await db!.collections.count(), members: await db!.collectionMembers.count(), rows: rows.length, corrections: rows.filter((row) => row.extracted).length };
    for (const tab of tabs) tab.close();
    return result;
  },
  async reviewRollsBack() {
    const db = await openDatabase({ name: name('review') });
    const word = makeWord('w', 'Apfel', 'der', 'elma');
    await db.words.add(word);
    const failing = () => {
      throw new Error('boom');
    };
    db.reviewLogs.hook('creating', failing);
    const rejected = await saveReview(db, { word, track: 'to_meaning', expected: null, result: 'correct', correct: true, hinted: false, at: T0, retry: false }).then(() => false, () => true);
    db.reviewLogs.hook('creating').unsubscribe(failing);
    const result = { rejected, cards: await db.cards.count(), logs: await db.reviewLogs.count() };
    db.close();
    return result;
  },
  async articleChangeResetsOneCard() {
    const db = await openDatabase({ name: name('article') });
    await db.words.add(makeWord('w', 'Apfel', 'der', 'elma'));
    await db.cards.bulkAdd([makeCard('w', 'article'), makeCard('w', 'to_meaning'), makeCard('w', 'to_word')]);
    await updateWord(db, 'w', { term: 'Apfel', article: 'die', meanings: ['elma'], plural: null }, T0);
    const result = (await db.cards.toArray()).map((card) => card.track).sort();
    db.close();
    return result;
  },
  async practiceIsolation() {
    const db = await openDatabase({ name: name('practice') });
    await seedLibrary(db);
    const before = JSON.stringify(await db.cards.toArray());
    await recordPracticeAttempt(db, { wordId: uuid('w-apfel'), track: 'to_meaning', at: T0, result: 'wrong' });
    const same = before === JSON.stringify(await db.cards.toArray());
    db.close();
    return same;
  },
  async backupRoundTrip() {
    const source = await openDatabase({ name: name('src') });
    await seedLibrary(source);
    const text = await exportBackupText(source, T0);
    const target = await openDatabase({ name: name('dst') });
    await target.words.add(makeWord('old', 'Alt', null, 'eski'));
    const parsed = parseBackup(text);
    if (!parsed.ok) throw new Error('parse failed');
    await restoreBackup(target, parsed.backup);
    const [a, b] = [await createBackup(source, T0), await createBackup(target, T0)];
    const same = (['words', 'cards', 'reviewLogs', 'collections', 'collectionMembers', 'sources', 'importRows'] as const).every((t) => JSON.stringify(a.tables[t]) === JSON.stringify(b.tables[t]));
    const fuss = (await target.words.get(uuid('w-fuss')))?.term;
    source.close();
    target.close();
    return { same, fuss };
  },
  async failedRestoreKeepsData() {
    const source = await openDatabase({ name: name('src') });
    await seedLibrary(source);
    const parsed = parseBackup(await exportBackupText(source, T0));
    source.close();
    if (!parsed.ok) throw new Error('parse failed');
    const target = await openDatabase({ name: name('dst') });
    await target.words.add(makeWord('keep', 'Bleiben', null, 'kalmak'));
    const failing = () => {
      throw new Error('boom');
    };
    target.collections.hook('creating', failing);
    const rejected = await restoreBackup(target, parsed.backup).then(() => false, () => true);
    target.collections.hook('creating').unsubscribe(failing);
    const ids = (await target.words.toArray()).map((w) => w.id);
    target.close();
    return { rejected, ids };
  },
  async newerSchemaRefused() {
    const n = name('newer');
    const newer = await openDatabase({ name: n, migrations: [...MIGRATIONS, next] });
    await newer.words.add(makeWord('a', 'Fuß', 'der', 'ayak'));
    newer.close();
    const error = await openDatabase({ name: n }).catch((e: unknown) => e);
    const again = await openDatabase({ name: n, migrations: [...MIGRATIONS, next] });
    const result = { refused: error instanceof NewerSchemaError, words: await again.words.count(), verno: again.verno };
    again.close();
    return result;
  },
  async failedMigrationRollsBack() {
    const n = name('mig');
    const db = await openDatabase({ name: n });
    await db.words.add(makeWord('a', 'Fuß', 'der', 'ayak'));
    db.close();
    const bad: Migration = {
      version: SCHEMA_VERSION + 1,
      stores: { notes: '&id' },
      upgrade: async (tx) => {
        await tx.table('words').toCollection().modify((w: Record<string, unknown>) => {
          w.damaged = true;
        });
        throw new Error('migration bug');
      },
    };
    const error = await openDatabase({ name: n, migrations: [...MIGRATIONS, bad] }).catch((e: unknown) => e);
    const again = await openDatabase({ name: n });
    const word = await again.words.get('a');
    const result = { reported: error instanceof MigrationFailedError, term: word?.term, damaged: word !== undefined && 'damaged' in word, verno: again.verno };
    again.close();
    return result;
  },
  async upgradeClosesOtherConnection() {
    const n = name('tabs');
    let notified = false;
    const first = await openDatabase({ name: n, onClosedByUpgrade: () => (notified = true) });
    const second = await openDatabase({ name: n, migrations: [...MIGRATIONS, next] });
    const result = { notified, firstOpen: first.isOpen(), secondVersion: second.verno };
    second.close();
    return result;
  },
  async importRollsBack() {
    const db = await openDatabase({ name: name('import') });
    await seedLibrary(db);
    const before = JSON.stringify(await createBackup(db, T0));
    let calls = 0;
    const failing = () => {
      if (++calls === 2) throw new Error('boom');
    };
    db.importRows.hook('creating', failing);
    const drafts = [blankDraft('1', 0, { term: 'Birne', article: 'die', meaning: 'armut' }), blankDraft('2', 1, { term: 'Apfel', article: 'der', meaning: 'elma, alma' })];
    const rejected = await commitImport(db, { source: { language: 'de', fileName: 'a.csv', fileHash: 'h' }, drafts, target: { kind: 'new_collection', name: 'Yeni' } }, T0).then(() => false, () => true);
    db.importRows.hook('creating').unsubscribe(failing);
    const same = before === JSON.stringify(await createBackup(db, T0));
    db.close();
    return { rejected, same };
  },
  async wordEditAndDelete() {
    const db = await openDatabase({ name: name('lifecycle') });
    await seedLibrary(db);
    await db.cards.update([uuid('w-apfel'), 'to_meaning'], { fsrs: await applyGrade(await createFsrsState(T0), 'good', T0) });
    const logs = JSON.stringify(await db.reviewLogs.toArray());
    await updateWord(db, uuid('w-apfel'), { term: 'Apfelbaum', article: 'der', meanings: ['elma ağacı'], plural: null }, T0);
    const after = await db.reviewLogs.toArray();
    // The skill that had been answered says it started over; every answer stays as it was.
    const editKeptLogs = JSON.stringify(after.filter((log) => log.mode !== 'reset')) === logs;
    const resets = after.filter((log) => log.mode === 'reset').length;
    const editDroppedCards = (await db.cards.where('wordId').equals(uuid('w-apfel')).count()) === 0 || (await db.cards.toArray()).every((card) => card.wordId !== uuid('w-apfel'));
    const others = (await db.words.count()) - 1;
    await deleteWord(db, uuid('w-apfel'));
    const gone = (await db.words.get(uuid('w-apfel'))) === undefined && (await db.reviewLogs.where('wordId').equals(uuid('w-apfel')).count()) === 0 && (await db.collectionMembers.where('wordId').equals(uuid('w-apfel')).count()) === 0;
    const outcome = await addWord(db, { term: 'Apfelbaum', article: 'der', meanings: ['elma ağacı'], plural: null }, null, [], T0, 'de');
    const fresh = outcome.kind === 'saved' && outcome.word.id !== uuid('w-apfel') && (await db.reviewLogs.where('wordId').equals(outcome.word.id).count()) === 0;
    const kept = (await db.words.count()) === others + 1 && (await db.sources.count()) === 1 && (await db.collections.count()) === 2;
    db.close();
    return { editKeptLogs, resets, editDroppedCards, gone, fresh, kept };
  },
  async deleteRollsBack() {
    const db = await openDatabase({ name: name('delete') });
    await seedLibrary(db);
    const before = JSON.stringify(await createBackup(db, T0));
    const failing = () => {
      throw new Error('boom');
    };
    db.words.hook('deleting', failing);
    const rejected = await deleteWord(db, uuid('w-apfel')).then(() => false, () => true);
    db.words.hook('deleting').unsubscribe(failing);
    const same = before === JSON.stringify(await createBackup(db, T0));
    db.close();
    return { rejected, same };
  },
  async collectionDeleteProtectsData() {
    const db = await openDatabase({ name: name('collections') });
    await seedLibrary(db);
    const words = (await listWords(db, 'de')).length;
    const cards = await db.cards.count();
    const logs = await db.reviewLogs.count();
    await deleteCollections(db, [uuid('g-custom')]);
    const sourceMember = (await db.collectionMembers.get([uuid('g-pdf'), uuid('w-apfel')])) !== undefined;
    await deleteCollections(db, [uuid('g-pdf')]);
    const result = { sourceGone: (await db.collections.get(uuid('g-pdf'))) === undefined, kept: (await listWords(db, 'de')).length === words && (await db.cards.count()) === cards && (await db.reviewLogs.count()) === logs, sourceMember };
    db.close();
    return result;
  },
  async fsrsChain() {
    let state = await createFsrsState(T0);
    let now = T0;
    const days: number[] = [];
    for (let i = 0; i < 7; i++) {
      state = await applyGrade(state, 'good', now);
      if (i > 0) days.push(Math.round((state.dueAt - now) / DAY));
      now = state.dueAt;
    }
    return days;
  },
  async fsrsStoredAndContinued() {
    const db = await openDatabase({ name: name('fsrs') });
    let state = await createFsrsState(T0);
    state = await applyGrade(state, 'good', T0);
    await db.cards.add({ wordId: 'w', track: 'to_meaning', fsrs: state, schedulerVersion: 'x' });
    const stored = (await db.cards.get(['w', 'to_meaning']))!.fsrs;
    const same = JSON.stringify(await applyGrade(stored, 'good', state.dueAt)) === JSON.stringify(await applyGrade(state, 'good', state.dueAt));
    db.close();
    return same;
  },
  async devicesStayInStep() {
    const { server, devices } = await devicesOf(3);
    const random = randomOf(3);
    for (let step = 0; step < 150; step++) {
      const device = devices[step % 3]!;
      await act(device.db, random, T0 + step * 60_000);
      if (step % 10 === 9) await device.sync();
    }
    await settleAll(devices);
    const result = { problems: await expectAgreement(server, devices), words: (await devices[0]!.db.words.count()) > 0 };
    for (const { db } of devices) db.close();
    return result;
  },
  async changeAndNoteStandTogether() {
    const { devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const rejected = await db
      .transaction('rw', db.words, async () => {
        await db.words.add(makeWord(uuid('w'), 'Apfel', 'der', 'elma'));
        throw new Error('boom');
      })
      .then(() => false, () => true);
    const undone = [await db.words.count(), (await db.sync.toArray()).map((row) => row.key)];
    await db.words.add(makeWord(uuid('w'), 'Apfel', 'der', 'elma'));
    const noted = (await db.sync.toArray()).map((row) => row.key).sort();
    db.close();
    return { rejected, undone, noted, id: uuid('w') };
  },
};

(window as unknown as { runHarness: (test: string) => Promise<unknown> }).runHarness = (test) => tests[test]!();
