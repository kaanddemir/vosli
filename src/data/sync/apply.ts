import Dexie from 'dexie';
import { identityKey } from '../../core/identity';
import { LEARNING_LANGUAGES } from '../../core/languages/capabilities';
import { createFsrsState } from '../../core/scheduling/fsrs';
import { linkErrors, recordErrors, type Row } from '../backupRules';
import type { AppDatabase } from '../db';
import { learningMetaEntries, readOnboarding } from '../learningMeta';
import { noteUnsaved } from '../unsaved';
import { mergeChanges, type MergeReport } from './merge';
import { isHeld, isNote, keyOf, noteKey, primaryKeyOf, STATE_KEY, SYNC_TABLES, SYNCED_SETTINGS, type AnyRecord, type Held, type Note, type SyncRecords, type SyncState, type SyncTable } from './records';
import { shelvesOf, type Shelves } from './shelf';
import { quietly } from './tracking';
import type { Change } from './transport';

/** Something pulled is not what the format allows. Nothing was changed. */
export class PulledDataError extends Error {
  override readonly name = 'PulledDataError';
}
/** Something pulled points at a record that is not there. Nothing was changed; reading everything again may help. */
export class BrokenLinkError extends Error {
  override readonly name = 'BrokenLinkError';
}
/** The learner signed out, or another account took over, while the answer was on its way. */
export class AccountChangedError extends Error {
  override readonly name = 'AccountChangedError';
}

/** Above this many words it is quicker to read the tables whole. */
const FEW_WORDS = 300;

const rows = (records: readonly object[]) => records as unknown as Row[];

/** Pulled records are judged by the rules of a backup, one by one. How they fit together shows after the merge. */
function checkPulled(changes: readonly Change[]): void {
  const tables: Record<string, object[]> = Object.fromEntries(SYNC_TABLES.map((table) => [table, []]));
  const last = new Map<string, AnyRecord>();
  for (const change of changes) {
    if (!tables[change.table]) throw new PulledDataError(`Unknown table ${String(change.table)}`);
    if (!('deleted' in change)) last.set(`${change.table}/${keyOf(change.table, change.record as never)}`, change.record);
  }
  for (const [key, record] of last) tables[key.slice(0, key.indexOf('/'))]!.push(record);
  // Two words may pass a name on between two pages, so only the state after the merge must be free of doubles.
  const error = recordErrors(tables as unknown as Row).find(({ code }) => code !== 'duplicate_key');
  if (error) throw new PulledDataError(`${error.code} ${error.detail}`);
  for (const word of tables.words as SyncRecords['words'][]) if (word.identityKey !== identityKey(word.term, word.article, word.senseTag)) throw new PulledDataError(`identity ${word.id}`);
}

/** Every word, list, source and setting, and of what hangs on them only what the changes can touch. */
async function load(db: AppDatabase, changes: readonly Change[], notes: ReadonlyMap<string, Note>, held: readonly Held[], whole: boolean): Promise<Shelves> {
  const [words, collections, sources, meta] = await Promise.all([db.words.toArray(), db.collections.toArray(), db.sources.toArray(), db.meta.toArray()]);
  const ids = new Set<string>();
  const lists = new Set<string>();
  const files = new Set<string>();
  const answers: string[] = [];
  const identities = new Set<string>();
  for (const change of changes) {
    const { table } = change;
    if ('deleted' in change) {
      if (table === 'words') ids.add(change.key);
      else if (table === 'cards') ids.add(change.key.split('/')[0]!);
      else if (table === 'collections') lists.add(change.key);
      else if (table === 'sources') files.add(change.key);
      else if (table === 'reviewLogs') answers.push(change.key);
      else if (table === 'collectionMembers') ids.add(change.key.split('/')[1]!);
      else if (table === 'importRows') ids.add(change.key.split('/')[3]!);
    } else if (table === 'words') {
      ids.add(change.record.id);
      identities.add(`${change.record.language}|${change.record.identityKey}`);
    } else if ('wordId' in change.record) {
      ids.add(change.record.wordId);
      // This device may have the same answer for another word, so it is not found by the word alone.
      if (table === 'reviewLogs' && notes.has(noteKey(table, change.record.id))) answers.push(change.record.id);
    }
  }
  for (const copy of held) ids.add(copy.why === 'deleted' || copy.why === 'too_large' ? copy.word.id : copy.key.split('/')[2]!);
  for (const word of words) if (identities.has(`${word.language}|${word.identityKey}`)) ids.add(word.id);
  for (const log of await db.reviewLogs.bulkGet(answers)) if (log) ids.add(log.wordId);
  // One that was never sent may turn out to be one the cloud has under another id.
  for (const { id } of collections) if (notes.get(`collections/${id}`)?.base === null) lists.add(id);
  for (const { id } of sources) if (notes.get(`sources/${id}`)?.base === null) files.add(id);

  const [cards, reviewLogs, members, importRows] =
    whole || ids.size > FEW_WORDS
      ? await Promise.all([db.cards.toArray(), db.reviewLogs.toArray(), db.collectionMembers.toArray(), db.importRows.toArray()])
      : await Promise.all([
          Promise.all([...ids].map((id) => db.cards.where('[wordId+track]').between([id, Dexie.minKey], [id, Dexie.maxKey]).toArray())).then((found) => found.flat()),
          db.reviewLogs.where('wordId').anyOf([...ids]).toArray(),
          Promise.all([db.collectionMembers.where('wordId').anyOf([...ids]).toArray(), ...[...lists].map((id) => db.collectionMembers.where('[collectionId+wordId]').between([id, Dexie.minKey], [id, Dexie.maxKey]).toArray())]).then((found) => found.flat()),
          Promise.all([db.importRows.where('wordId').anyOf([...ids]).toArray(), ...[...files].map((id) => db.importRows.where('[sourceId+page+rowIndex+wordId]').between([id, Dexie.minKey], [id, Dexie.maxKey]).toArray())]).then((found) => found.flat()),
        ]);
  return shelvesOf({ words, collections, sources, meta, cards, reviewLogs, collectionMembers: members, importRows });
}

/** Whatever changed must point at something, in its own language. */
function checkLinks(local: Shelves): void {
  const all = (table: SyncTable) => rows(local[table].entries().map(([, record]) => record));
  const changed = (table: SyncTable) => rows([...local[table].touched].flatMap((key) => local[table].get(key) ?? []));
  const [error] = linkErrors({ words: all('words'), collections: all('collections'), sources: all('sources'), cards: changed('cards'), reviewLogs: changed('reviewLogs'), collectionMembers: changed('collectionMembers'), importRows: changed('importRows') });
  if (error) throw new BrokenLinkError(`${error.code} ${error.detail}`);
}

export interface PulledChanges {
  userId: string;
  changes: readonly Change[];
  /** The account's revision once all of it is applied. */
  rev: number;
  /** Read from the beginning, to find what a broken link lost. */
  everything?: boolean;
  sent?: ReadonlyMap<string, AnyRecord>;
}

/**
 * Merges what was pulled and writes the result with the new cursor, in one transaction: interrupted, nothing has
 * changed and the same pages are asked for again.
 */
export async function applyPulled(db: AppDatabase, { userId, changes, rev, everything = false, sent }: PulledChanges, now: number): Promise<MergeReport> {
  checkPulled(changes);
  // Loaded before the transaction, which waits for nothing but the database and the arithmetic of schedules.
  await createFsrsState(now);
  return quietly(db, async () => {
    const stored = await db.sync.toArray();
    const state = stored.find((row): row is SyncState => row.key === STATE_KEY);
    if (state?.userId !== userId) throw new AccountChangedError();
    const notes = new Map(stored.filter(isNote).map((row) => [row.key, { ...row }]));
    const held = new Map(stored.filter(isHeld).map((row) => [row.key, row]));

    if (state.replace) {
      for (const table of SYNC_TABLES) if (table !== 'meta') await db.table(table).clear();
      await db.meta.bulkDelete([...SYNCED_SETTINGS]);
      notes.clear();
    }
    const first = state.syncedAt === null;
    const local = await load(db, changes, notes, [...held.values()], first || everything);
    const report = await Dexie.waitFor(mergeChanges({ local, notes, held, changes, first, everything, ...(sent ? { sent } : {}) }));
    checkLinks(local);

    let changed = false;
    // All old forms go first, so two words may pass an identity on.
    for (const table of SYNC_TABLES) {
      const touched = [...local[table].touched];
      changed ||= touched.length > 0;
      await db.table(table).bulkDelete(touched.map((key) => primaryKeyOf(table, key)));
      await db.table(table).bulkPut(touched.flatMap((key) => (local[table].get(key) as AnyRecord | undefined) ?? []));
    }
    const kept = new Set([...notes.keys(), ...held.keys(), STATE_KEY]);
    await db.sync.bulkDelete(stored.map((row) => row.key).filter((key) => !kept.has(key)));
    const { replace: _, ...rest } = state;
    await db.sync.bulkPut([...notes.values(), ...held.values(), { ...rest, cursor: rev }]);

    if (changed) {
      // What came in is in no backup of this device.
      await noteUnsaved(db, now);
      await settleFirstStart(db, local, now);
    }
    return report;
  });
}

/** Words from an account answer the welcome's question, and a new device opens where most of them are. */
async function settleFirstStart(db: AppDatabase, local: Shelves, now: number): Promise<void> {
  if (local.words.size === 0 || (await readOnboarding(db))) return;
  const count = new Map(LEARNING_LANGUAGES.map((language) => [language, 0]));
  for (const [, word] of local.words.entries()) count.set(word.language, (count.get(word.language) ?? 0) + 1);
  const most = LEARNING_LANGUAGES.reduce((best, language) => (count.get(language)! > count.get(best)! ? language : best));
  await db.meta.bulkPut(learningMetaEntries(most, { via: 'restore', at: now }));
}
