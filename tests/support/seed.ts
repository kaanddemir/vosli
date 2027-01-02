import { SCHEDULER_VERSION } from '../../src/core/scheduling/fsrs';
import type { AppDatabase } from '../../src/data/db';
import { studyDayOf } from '../../src/core/studyDay';
import { recordPracticeAttempt } from '../../src/data/repository';
import { makeCard, makeFsrs, makeWord, T0 } from './fixtures';
import { uuid } from './ids';

/** A small library that exercises every table and the special characters that matter. */
export async function seedLibrary(db: AppDatabase): Promise<void> {
  await db.words.bulkAdd([
    makeWord(uuid('w-apfel'), 'Apfel', 'der', 'elma'),
    makeWord(uuid('w-fuss'), 'Fuß', 'der', 'ayak'),
    makeWord(uuid('w-morgen-noun'), 'Morgen', 'der', 'sabah'),
    makeWord(uuid('w-morgen'), 'morgen', null, 'yarın'),
    makeWord(uuid('w-spinat'), 'Spinat', 'der', 'ıspanak'),
  ]);
  await db.cards.bulkAdd([makeCard(uuid('w-apfel'), 'to_meaning'), makeCard(uuid('w-apfel'), 'to_word'), makeCard(uuid('w-fuss'), 'to_meaning', T0 + 86_400_000)]);
  await db.sources.add({ id: uuid('s1'), language: 'de', fileName: 'bolum-1.pdf', fileHash: 'hash-1', importedAt: T0 });
  await db.collections.bulkAdd([
    { id: uuid('g-pdf'), language: 'de', kind: 'pdf', name: 'bolum-1.pdf', position: 0, sourceId: uuid('s1'), createdAt: T0 },
    { id: uuid('g-custom'), language: 'de', kind: 'custom', name: 'Zor', position: 1, sourceId: null, createdAt: T0 },
  ]);
  await db.importRows.add({ sourceId: uuid('s1'), page: 1, rowIndex: 0, wordId: uuid('w-apfel') });
  await db.collectionMembers.bulkAdd([
    { collectionId: uuid('g-pdf'), wordId: uuid('w-apfel'), addedAt: T0 },
    { collectionId: uuid('g-custom'), wordId: uuid('w-apfel'), addedAt: T0 },
  ]);
  const scheduled = (await db.cards.get([uuid('w-apfel'), 'to_meaning']))!;
  const next = makeFsrs(T0 + 600_000);
  await db.reviewLogs.add({ id: crypto.randomUUID(), mode: 'scheduled', wordId: uuid('w-apfel'), track: 'to_meaning', at: T0, result: 'correct', grade: 'good', day: studyDayOf(T0), wasNew: true, schedulerVersion: SCHEDULER_VERSION });
  await db.cards.put({ ...scheduled, fsrs: next, schedulerVersion: SCHEDULER_VERSION });
  await recordPracticeAttempt(db, { wordId: uuid('w-spinat'), track: 'to_word', at: T0, result: 'correct' });
}
