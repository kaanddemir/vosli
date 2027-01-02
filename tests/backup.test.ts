import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { blankDraft } from '../src/core/importReview';
import { applyGrade, createFsrsState } from '../src/core/scheduling/fsrs';
import { studyDayOf } from '../src/core/studyDay';
import { createBackup, DamagedBackupError, exportBackupText, parseBackup, restoreBackup, type BackupFile, type ParsedBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { commitImport } from '../src/data/importCommit';
import { SCHEMA_VERSION } from '../src/data/schema';
import { recordPracticeAttempt } from '../src/data/repository';
import { saveReview } from '../src/data/smartReview';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

function expectOk(parsed: ParsedBackup): BackupFile {
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.backup;
}
type Row = Record<string, unknown>;
/** The first card, as answered at T0. */
const reviewedCard = (backup: BackupFile): Row => Object.assign(backup.tables.cards[0]!.fsrs as Row, { stability: 5, difficulty: 5, state: 2, lastReviewAt: T0, lastReviewDay: studyDayOf(T0) });
const scheduledLog = (backup: BackupFile): Row => backup.tables.reviewLogs.find((log) => log.mode === 'scheduled')!;
const codes = (parsed: ParsedBackup) => (parsed.ok ? [] : parsed.errors.map((e) => e.code));

async function validBackup(): Promise<BackupFile> {
  const db = await fresh();
  await seedLibrary(db);
  return JSON.parse(await exportBackupText(db, T0)) as BackupFile;
}

describe('backup round trip', () => {
  it('restores every table exactly', async () => {
    const source = await fresh();
    await seedLibrary(source);
    const text = await exportBackupText(source, T0);
    const before = await createBackup(source, T0);

    const target = await fresh();
    await target.words.add(makeWord('old', 'Alt', null, 'eski'));
    await restoreBackup(target, expectOk(parseBackup(text)));
    const after = await createBackup(target, T0);

    expect(after.tables.words).toEqual(before.tables.words);
    expect(after.tables.cards).toEqual(before.tables.cards);
    expect(after.tables.reviewLogs).toEqual(before.tables.reviewLogs);
    expect(after.tables.collections).toEqual(before.tables.collections);
    expect(after.tables.collectionMembers).toEqual(before.tables.collectionMembers);
    expect(after.tables.sources).toEqual(before.tables.sources);
    expect(after.tables.importRows).toEqual(before.tables.importRows);
    expect(await target.words.get('old')).toBeUndefined();
  });

  it('keeps German and Turkish characters intact', async () => {
    const source = await fresh();
    await seedLibrary(source);
    const target = await fresh();
    await restoreBackup(target, expectOk(parseBackup(await exportBackupText(source, T0))));
    expect((await target.words.get(uuid('w-fuss')))?.term).toBe('Fuß');
    expect((await target.words.get(uuid('w-spinat')))?.meanings[0]).toBe('ıspanak');
  });

  it('accepts a file with a byte order mark', async () => {
    const source = await fresh();
    expect(parseBackup(`﻿${await exportBackupText(source, T0)}`).ok).toBe(true);
  });

  it('keeps the id of every answer, and gives the next one an id of its own', async () => {
    const source = await fresh();
    await seedLibrary(source);
    const text = await exportBackupText(source, T0);
    const target = await fresh();
    await restoreBackup(target, expectOk(parseBackup(text)));
    const ids = await target.reviewLogs.toCollection().primaryKeys();
    expect(ids).toEqual(await source.reviewLogs.toCollection().primaryKeys());
    await recordPracticeAttempt(target, { wordId: uuid('w-apfel'), track: 'to_meaning', at: T0, result: 'wrong' });
    const after = await target.reviewLogs.toCollection().primaryKeys();
    expect(after).toHaveLength(ids.length + 1);
    expect(after).toEqual(expect.arrayContaining(ids));
  });

  it('records the backup time', async () => {
    const db = await fresh();
    await exportBackupText(db, T0);
    expect((await db.meta.get('lastBackupAt'))?.value).toBe(T0);
  });

  it('does not count a file that could not be restored, but still hands it over', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await exportBackupText(db, T0);
    await db.reviewLogs.add({ id: crypto.randomUUID(), mode: 'practice', wordId: uuid('gone'), track: 'to_meaning', at: T0, result: 'correct' });
    const error = await exportBackupText(db, T0 + 5).then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(DamagedBackupError);
    const { text, errors } = error as DamagedBackupError;
    expect(errors.map((entry) => entry.code)).toEqual(['broken_reference']);
    expect((JSON.parse(text) as BackupFile).tables.words).toHaveLength(5);
    expect((await db.meta.get('lastBackupAt'))?.value).toBe(T0);
    expect(await db.words.count()).toBe(5);
  });

  it('leaves existing data untouched when a restore fails midway', async () => {
    const source = await fresh();
    await seedLibrary(source);
    const backup = expectOk(parseBackup(await exportBackupText(source, T0)));
    const target = await fresh();
    await target.words.add(makeWord('keep', 'Bleiben', null, 'kalmak'));
    const failing = () => {
      throw new Error('disk full');
    };
    target.collections.hook('creating', failing);
    await expect(restoreBackup(target, backup)).rejects.toBeTruthy();
    target.collections.hook('creating').unsubscribe(failing);
    expect((await target.words.toArray()).map((w) => w.id)).toEqual(['keep']);
    expect(await target.cards.count()).toBe(0);
  });
});

describe('backup validation', () => {
  it('rejects text that is not JSON', () => expect(codes(parseBackup('hello'))).toEqual(['not_json']));
  it('rejects JSON from another app', () => expect(codes(parseBackup('{"app":"other","tables":{}}'))).toEqual(['not_a_backup']));

  it('rejects a backup from a newer schema', async () => {
    const backup = await validBackup();
    expect(codes(parseBackup(JSON.stringify({ ...backup, schemaVersion: SCHEMA_VERSION + 1 })))).toEqual(['unknown_format']);
  });

  it('rejects a newer backup format', async () => {
    const backup = await validBackup();
    expect(codes(parseBackup(JSON.stringify({ ...backup, backupVersion: 99 })))).toEqual(['unknown_format']);
  });

  it('rejects a missing table', async () => {
    const backup = await validBackup();
    const { cards: _cards, ...tables } = backup.tables;
    expect(codes(parseBackup(JSON.stringify({ ...backup, tables })))).toContain('unknown_format');
    expect(codes(parseBackup(JSON.stringify({ ...backup, tables: { ...backup.tables, cards: {} } })))).toContain('invalid_record');
  });

  it('rejects a malformed word instead of skipping it', async () => {
    const backup = await validBackup();
    delete backup.tables.words[0]!.term;
    const parsed = parseBackup(JSON.stringify(backup));
    expect(codes(parsed)).toEqual(['invalid_record']);
    expect(parsed.ok ? '' : parsed.errors[0]?.detail).toBe('words[0]');
  });

  it('rejects an FSRS state with a date string, which the scheduler could not use', async () => {
    const backup = await validBackup();
    (backup.tables.cards[0]!.fsrs as Record<string, unknown>).dueAt = '2026-01-01T00:00:00Z';
    expect(codes(parseBackup(JSON.stringify(backup)))).toContain('invalid_record');
  });

  it.each<[string, (backup: BackupFile, time: number) => void]>([
    ['when it was made', (backup, time) => (backup.exportedAt = time)],
    ['a word', (backup, time) => (backup.tables.words[0]!.updatedAt = time)],
    ['a favorite', (backup, time) => (backup.tables.words[0]!.favoritedAt = time)],
    ['a card', (backup, time) => { const card = backup.tables.cards[0]!; (card.fsrs as { dueAt: number }).dueAt = time; }],
    ['a last review', (backup, time) => ((backup.tables.cards[0]!.fsrs as { lastReviewAt: number }).lastReviewAt = time)],
    ['an answer', (backup, time) => (backup.tables.reviewLogs[0]!.at = time)],
    ['a collection', (backup, time) => (backup.tables.collections[0]!.createdAt = time)],
    ['a membership', (backup, time) => (backup.tables.collectionMembers[0]!.addedAt = time)],
    ['an import', (backup, time) => (backup.tables.sources[0]!.importedAt = time)],
    ['the first start', (backup, time) => backup.tables.meta.push({ key: 'onboarding', value: { via: 'welcome', at: time } })],
    ['the last backup', (backup, time) => backup.tables.meta.push({ key: 'lastBackupAt', value: time })],
    ['the goal history', (backup, time) => backup.tables.meta.push({ key: 'goalHistory', value: [{ at: time, target: 5 }] })],
  ])('rejects a time that cannot be, for %s', async (_, set) => {
    const backup = await validBackup();
    backup.tables.meta = backup.tables.meta.filter((row) => row.key === 'learningLanguage');
    for (const time of [-1, Date.UTC(10_000, 0, 1), 1e300]) {
      set(backup, time);
      expect(new Set(codes(parseBackup(JSON.stringify(backup)))), String(time)).toEqual(new Set(['invalid_date']));
      backup.tables.meta = backup.tables.meta.filter((row) => row.key === 'learningLanguage');
    }
  });

  it.each<[string, (backup: BackupFile) => Record<string, unknown>, unknown[]]>([
    ['a state', reviewedCard, [4, -1, 1.5, 0]],
    ['a learning step', reviewedCard, [-1, 0.5, 1, 99]],
    ['a day of the last answer', reviewedCard, [0, 20_000, studyDayOf(T0) + 0.5, studyDayOf(T0) + 2, null]],
    ['a difficulty', reviewedCard, [0, 0.5, -3, 10.01, 50]],
    ['a stability', reviewedCard, [-1, 0, 0.0009, 36_501, 1e12]],
    ['a study day', scheduledLog, [0, 20_000, studyDayOf(T0) + 0.5, studyDayOf(T0) - 2]],
    ['a grade', scheduledLog, ['easy', 'Good', '']],
    ['a result', scheduledLog, ['nonsense', 'Correct']],
    ['a practice result', (backup) => backup.tables.reviewLogs.find((log) => log.mode === 'practice')!, ['nonsense']],
  ])('rejects %s it does not know, and says so', async (what, find, values) => {
    const FIELDS: Record<string, string> = { 'a state': 'state', 'a learning step': 'learningStep', 'a day of the last answer': 'lastReviewDay', 'a difficulty': 'difficulty', 'a stability': 'stability', 'a study day': 'day', 'a grade': 'grade' };
    for (const value of values) {
      const backup = await validBackup();
      find(backup)[FIELDS[what] ?? 'result'] = value;
      expect(codes(parseBackup(JSON.stringify(backup))), String(value)).toEqual(['invalid_review']);
    }
  });

  it('accepts a schedule at the bounds of the model, and refuses one never answered that claims a memory', async () => {
    const backup = await validBackup();
    const check = (fsrs: Row) => codes(parseBackup(JSON.stringify({ ...backup, tables: { ...backup.tables, cards: [{ ...backup.tables.cards[0]!, fsrs }] } })));
    const fresh = await createFsrsState(T0) as unknown as Row;
    const reviewed = { ...reviewedCard(backup) };
    for (const edge of [{ stability: 0.001, difficulty: 1 }, { stability: 36_500, difficulty: 10 }, { state: 1, learningStep: 1 }, { state: 3 }]) expect(check({ ...reviewed, ...edge }), JSON.stringify(edge)).toEqual([]);
    expect(check(fresh)).toEqual([]);
    for (const wrong of [{ ...fresh, stability: 1, difficulty: 5 }, { ...fresh, learningStep: 1 }, { ...fresh, lastReviewDay: 0 }, { ...reviewed, lastReviewAt: null, lastReviewDay: null }, { ...reviewed, state: 1, learningStep: 2 }, { ...reviewed, state: 3, learningStep: 1 }]) expect(check(wrong), JSON.stringify(wrong)).toEqual(['invalid_review']);
  });

  it('keeps every answer, grade and schedule the app has ever written', async () => {
    const backup = await validBackup();
    const [log, card] = [scheduledLog(backup), backup.tables.cards[0]!];
    let state = await createFsrsState(T0);
    for (const grade of ['good', 'good', 'good', 'again', 'hard', 'good', 'again', 'again', 'good'] as const) {
      Object.assign(log, { grade });
      state = await applyGrade(state, grade, Math.max(T0, state.dueAt));
      Object.assign(card, { fsrs: state });
      expect(parseBackup(JSON.stringify(backup)).ok, grade).toBe(true);
    }
    for (const result of ['correct', 'article_wrong', 'article_missing', 'capitalization', 'transliteration', 'typo', 'other_word', 'also_valid', 'unknown_accepted', 'wrong']) {
      Object.assign(log, { result });
      expect(parseBackup(JSON.stringify(backup)).ok, result).toBe(true);
    }
    log.schedulerVersion = 'vosli-v0/FSRS-6/ts-fsrs@6.0.0';
    expect(parseBackup(JSON.stringify(backup)).ok).toBe(true);
  });

  it('keeps a backup from a device whose clock was wrong, and its reminder still comes', async () => {
    const backup = await validBackup();
    backup.exportedAt = T0 * 2;
    backup.tables.words[0]!.updatedAt = T0 * 2;
    backup.tables.words[1]!.createdAt = 0;
    const db = await fresh();
    await restoreBackup(db, expectOk(parseBackup(JSON.stringify(backup))), T0);
    expect((await db.meta.get('lastBackupAt'))?.value).toBe(T0);
    expect(await db.words.get(backup.tables.words[0]!.id as string)).toEqual(backup.tables.words[0]);
  });

  it('writes none of the fields it no longer needs', async () => {
    const db = await fresh();
    const drafts = [blankDraft('1', 1, { term: 'Haus', article: 'das', meaning: 'ev', flags: ['wrapped'] }), blankDraft('2', 2, { term: 'Baum', article: 'der', meaning: 'ağaç', excluded: true })];
    await commitImport(db, { source: { language: 'de', fileName: 'a.pdf', fileHash: 'h' }, drafts, target: { kind: 'new_collection', name: 'Zor' }, collections: { pdfName: 'a' } }, T0);
    const word = (await db.words.toArray())[0]!;
    await saveReview(db, { word, track: 'to_meaning', expected: null, result: 'correct', correct: true, hinted: false, articleMissed: true, at: T0, retry: false });
    const { tables } = expectOk(parseBackup(await exportBackupText(db, T0)));
    const counts = { cards: 2, reviewLogs: 1, collectionMembers: 2, importRows: 1 };
    for (const [table, count] of Object.entries(counts)) {
      const rows = tables[table as keyof typeof counts];
      expect(rows).toHaveLength(count);
      for (const row of rows) for (const field of ['due', 'sessionId', 'seq', 'importRowId', 'decision', 'flags', 'term', 'article', 'meaning']) expect(row).not.toHaveProperty(field);
    }
  });

  it('refuses a backup with other tables under the same numbers, even an empty one', async () => {
    const backup = await validBackup();
    const { collections: groups, collectionMembers: groupMembers, ...rest } = backup.tables;
    for (const tables of [{ ...rest, groups, groupMembers }, { words: [], cards: [], reviewLogs: [], groups: [], groupMembers: [], sources: [], importRows: [], meta: [] }]) {
      expect(parseBackup(JSON.stringify({ ...backup, tables }))).toEqual({ ok: false, errors: [{ code: 'unknown_format', detail: '1/1' }] });
    }
  });

  it.each<[string, (backup: BackupFile) => void, string]>([
    ['an answer without an id', (backup) => delete backup.tables.reviewLogs[0]!.id, 'invalid_record'],
    ['an answer counted instead of named', (backup) => (backup.tables.reviewLogs[0]!.id = 1), 'invalid_record'],
    ['the same answer twice', (backup) => backup.tables.reviewLogs.push({ ...backup.tables.reviewLogs[0]! }), 'duplicate_key'],
    ['the same import row twice', (backup) => backup.tables.importRows.push({ ...backup.tables.importRows[0]! }), 'duplicate_key'],
    ['an import row that became no word', (backup) => (backup.tables.importRows[0]!.wordId = null), 'invalid_record'],
    ['a remembered correction with a part missing', (backup) => (backup.tables.importRows[0]!.extracted = { term: 'Apfel' }), 'invalid_record'],
    ['a meaning that is no text', (backup) => (backup.tables.words[0]!.meanings = [{ text: 'elma' }]), 'invalid_record'],
    ['a collection without a position', (backup) => delete backup.tables.collections[0]!.position, 'invalid_record'],
    ['a member of no collection', (backup) => (backup.tables.collectionMembers[0]!.collectionId = uuid('ghost')), 'broken_reference'],
  ])('rejects %s', async (_name, damage, code) => {
    const backup = await validBackup();
    damage(backup);
    expect(codes(parseBackup(JSON.stringify(backup)))).toEqual([code]);
  });

  it('rejects a practice log carrying scheduling fields', async () => {
    const backup = await validBackup();
    const log = backup.tables.reviewLogs.find((row) => row.mode === 'practice')!;
    log.grade = 'good';
    expect(codes(parseBackup(JSON.stringify(backup)))).toContain('invalid_record');
  });

  it('rejects duplicate identities, which would fail on write', async () => {
    const backup = await validBackup();
    backup.tables.words.push({ ...backup.tables.words[0]!, id: uuid('another-id') });
    expect(codes(parseBackup(JSON.stringify(backup)))).toContain('duplicate_key');
  });

  it('rejects references to missing records', async () => {
    const backup = await validBackup();
    backup.tables.cards[0]!.wordId = uuid('ghost');
    expect(codes(parseBackup(JSON.stringify(backup)))).toContain('broken_reference');
  });
});
