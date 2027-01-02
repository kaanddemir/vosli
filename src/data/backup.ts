import Dexie from 'dexie';
import { isLearningLanguage, LEARNING_LANGUAGES, type LearningLanguage } from '../core/languages/capabilities';
import { newId } from '../core/id';
import { isMoment } from '../core/records';
import { createFsrsState } from '../core/scheduling/fsrs';
import { same } from '../core/sync/same';
import { countAnswers } from './repository';
import { backupErrors, canonicalTables, isNumber, isObject, metaValue, type BackupError, type Row } from './backupRules';
import { cardAfterMove } from './clockRepair';
import type { AppDatabase } from './db';
import { isOnboarding, LEARNING_LANGUAGE_KEY, learningMetaEntries, ONBOARDING_KEY, readLearningLanguage } from './learningMeta';
import { SCHEMA_VERSION, TABLE_NAMES, type TableName } from './schema';
import { noteReplaced, readSynced } from './sync/account';
import { noteKey, type AnyRecord } from './sync/records';
import { quietly } from './sync/tracking';
import type { Card, Onboarding, ReviewLog } from './types';
import { LAST_BACKUP_KEY } from './unsaved';

export type { BackupError };

const BACKUP_APP_ID = 'vosli';
const BACKUP_FORMAT_VERSION = 1;
const ENVELOPE: ReadonlySet<string> = new Set(['app', 'backupVersion', 'schemaVersion', 'exportedAt', 'tables']);
/** Few enough at a time for progress to move, and enough to lose no time to it. */
const RESTORE_CHUNK = 5000;

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  backupVersion: number;
  schemaVersion: number;
  exportedAt: number;
  tables: Record<TableName, Record<string, unknown>[]>;
}

/** What a backup holds, as the learner compares it with what is on the device. */
export interface BackupContents {
  words: Record<LearningLanguage, number>;
  collections: number;
  reviewLogs: number;
  learningLanguage: LearningLanguage;
}

export type ParsedBackup = { ok: true; backup: BackupFile; counts: Record<TableName, number>; contents: BackupContents; /** Records with characters no one can read any more. A mark stands in their place. */ marked: number } | { ok: false; errors: BackupError[] };

/**
 * Every table, every learning language, read at one moment. The file always names its learning language, as every
 * restore requires, even when the learner has not chosen one yet.
 */
export async function createBackup(db: AppDatabase, now: number): Promise<BackupFile> {
  return db.transaction('r', db.tables, async () => {
    const entries = await Promise.all(TABLE_NAMES.map(async (name) => [name, await db.table(name).toArray()] as const));
    const meta = entries.find(([name]) => name === 'meta')![1] as Row[];
    if (!isLearningLanguage(metaValue(meta, LEARNING_LANGUAGE_KEY))) meta.push({ key: LEARNING_LANGUAGE_KEY, value: await readLearningLanguage(db) });
    return {
      app: BACKUP_APP_ID,
      backupVersion: BACKUP_FORMAT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: now,
      tables: Object.fromEntries(entries) as BackupFile['tables'],
    };
  });
}

/** Something stored is damaged, so a restore would refuse the file. Its text is kept: a damaged copy is better than none. */
export class DamagedBackupError extends Error {
  override readonly name = 'DamagedBackupError';
  constructor(
    readonly text: string,
    readonly errors: readonly BackupError[],
  ) {
    super(`Backup cannot be restored: ${errors[0]?.code} ${errors[0]?.detail}`);
  }
}

/**
 * Creates the file text, reads it back by the rules of a restore, and only then records the backup time: a file that
 * could not be restored never counts as a backup.
 */
export async function exportBackupText(db: AppDatabase, now: number): Promise<string> {
  const text = JSON.stringify(await createBackup(db, now));
  const parsed = parseBackup(text);
  if (!parsed.ok) throw new DamagedBackupError(text, parsed.errors);
  await db.meta.put({ key: LAST_BACKUP_KEY, value: now });
  return text;
}

const refused = (code: BackupError['code'], detail: unknown = ''): ParsedBackup => ({ ok: false, errors: [{ code, detail: String(detail) }] });

/**
 * Validates a whole file before anything is written, and reports what is wrong instead of skipping rows: a backup that
 * fails is refused whole. Only the format and schema this app knows are read, never the nearest one. A file never says
 * which learning language it is from by its name or the interface language it was saved in, only by what it holds.
 */
export function parseBackup(text: string): ParsedBackup {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return refused('not_json');
  }
  if (!isObject(data) || data.app !== BACKUP_APP_ID || !isObject(data.tables)) return refused('not_a_backup');
  const { backupVersion, schemaVersion, exportedAt, tables } = data;
  if (!Number.isInteger(backupVersion) || !Number.isInteger(schemaVersion) || !isNumber(exportedAt)) return refused('not_a_backup');
  // The numbers alone do not tell: a file can carry them and hold other tables.
  if (backupVersion !== BACKUP_FORMAT_VERSION || schemaVersion !== SCHEMA_VERSION || TABLE_NAMES.some((name) => !(name in tables))) return refused('unknown_format', `${String(backupVersion)}/${String(schemaVersion)}`);

  // Kept out of sight, or dropped without a word, is no way to treat what a file holds.
  const unknown = [...Object.keys(data).filter((key) => !ENVELOPE.has(key)), ...Object.keys(tables).filter((name) => !(TABLE_NAMES as readonly string[]).includes(name))];
  if (unknown.length) return refused('unknown_field', unknown[0]);

  if (!isMoment(exportedAt)) return refused('invalid_date', 'exportedAt');

  const marked = canonicalTables(tables);
  const errors = backupErrors(tables);
  if (errors.length) return { ok: false, errors };

  const backup: BackupFile = { app: BACKUP_APP_ID, backupVersion: BACKUP_FORMAT_VERSION, schemaVersion: SCHEMA_VERSION, exportedAt, tables: tables as BackupFile['tables'] };
  const counts = Object.fromEntries(TABLE_NAMES.map((name) => [name, backup.tables[name].length])) as Record<TableName, number>;
  return { ok: true, backup, counts, contents: contentsOf(backup), marked };
}

function contentsOf({ tables }: BackupFile): BackupContents {
  const words = Object.fromEntries(LEARNING_LANGUAGES.map((language) => [language, 0])) as Record<LearningLanguage, number>;
  for (const word of tables.words) words[word.language as LearningLanguage]++;
  return { words, collections: tables.collections.length, reviewLogs: countAnswers(tables.reviewLogs), learningLanguage: metaValue(tables.meta, LEARNING_LANGUAGE_KEY) as LearningLanguage };
}

/**
 * Replaces all data, every learning language, in one transaction: nothing is merged. If anything fails, the existing
 * data stays exactly as it was. The backup is one that parseBackup accepted, and everything it needs is worked out
 * before the transaction begins: inside it, only the database is waited for. The learning language, how it was settled
 * and the last backup time are written in the same transaction. A restore settles the first-start choice, so no welcome
 * follows it. The last backup time is the backup's own, since that file holds exactly what is now on the device, but
 * never later than now: a time still to come, from a wrong clock, would silence the backup reminder until then.
 * `onProgress` hears how much of it is written, from 0 to 1.
 *
 * With an account, only this device changes and leaves the account, unless the learner chose all devices. Then every
 * difference is noted as a change, and an answer keeps the moment the account has for it, so an old file does not undo
 * a repaired clock. The caller synchronizes first.
 */
export async function restoreBackup(db: AppDatabase, backup: BackupFile, now = Date.now(), onProgress?: (share: number) => void, scope: 'device' | 'account' = 'device'): Promise<void> {
  const meta = backup.tables.meta;
  const language = metaValue(meta, LEARNING_LANGUAGE_KEY);
  if (!isLearningLanguage(language)) throw new Error('Backup has no learning language');
  const stored = metaValue(meta, ONBOARDING_KEY);
  const onboarding: Onboarding = isOnboarding(stored) ? stored : { via: 'restore', at: backup.exportedAt };

  const total = TABLE_NAMES.reduce((sum, name) => sum + backup.tables[name].length, 0);
  let written = 0;
  if (scope === 'account') await createFsrsState(now);
  await quietly(db, async () => {
    const before = scope === 'account' ? await readSynced(db) : null;
    const kept = before ? await Dexie.waitFor(withKnownMoments(backup.tables, before)) : backup.tables;
    for (const name of TABLE_NAMES) {
      const table = db.table(name);
      await table.clear();
      const rows = kept[name];
      for (let at = 0; at < rows.length; at += RESTORE_CHUNK) {
        const chunk = rows.slice(at, at + RESTORE_CHUNK);
        await table.bulkAdd(chunk);
        onProgress?.((written += chunk.length) / total);
      }
    }
    await db.meta.bulkPut([...learningMetaEntries(language, onboarding), { key: LAST_BACKUP_KEY, value: Math.min(backup.exportedAt, now) }]);
    await noteReplaced(db, before);
  });
}

/** The tables with every answer at the moment the account has for it, and the cards of those answers worked out again. */
async function withKnownMoments(tables: BackupFile['tables'], known: ReadonlyMap<string, AnyRecord>): Promise<BackupFile['tables']> {
  const histories = new Map<string, { log: ReviewLog; moved: ReviewLog }[]>();
  const affected = new Set<string>();
  const keep = (log: ReviewLog, now: ReviewLog, isMoved: boolean): ReviewLog => {
    const key = `${log.wordId}/${log.track}`;
    if (isMoved && log.mode !== 'practice') affected.add(key);
    const history = histories.get(key);
    if (history) history.push({ log, moved: now });
    else histories.set(key, [{ log, moved: now }]);
    return now;
  };
  const moved = (tables.reviewLogs as unknown as ReviewLog[]).map((log): ReviewLog => {
    const there = known.get(noteKey('reviewLogs', log.id)) as ReviewLog | undefined;
    // The account has it for another word: this file is from before two words became one. Its answer comes back beside that one.
    if (there && !same({ ...there, at: 0, day: 0 }, { ...log, at: 0, day: 0 })) return keep(log, { ...log, id: newId() }, false);
    const isMoved = there !== undefined && there.at !== log.at;
    const now: ReviewLog = !isMoved ? log : log.mode === 'scheduled' && there.mode === 'scheduled' ? { ...log, at: there.at, day: there.day } : { ...log, at: there.at };
    return keep(log, now, isMoved);
  });
  const cards: Card[] = [];
  for (const card of tables.cards as unknown as Card[]) {
    const key = `${card.wordId}/${card.track}`;
    const history = affected.has(key) ? histories.get(key)! : [];
    const moments = new Map(history.map((entry) => [entry.log.at, entry.moved.at]));
    cards.push(history.length ? await cardAfterMove(card, history.map((entry) => entry.log), history.map((entry) => entry.moved), (moment) => moments.get(moment) ?? moment) : card);
  }
  return { ...tables, reviewLogs: moved as unknown as Row[], cards: cards as unknown as Row[] };
}
