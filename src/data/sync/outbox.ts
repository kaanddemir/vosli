import { same } from '../../core/sync/same';
import type { AppDatabase } from '../db';
import type { Word } from '../types';
import { heldKey, isHeld, isNote, keyOf, noteKey, parseNoteKey, primaryKeyOf, STATE_KEY, SYNC_TABLES, type AnyRecord, type Held, type Note, type SyncRecords, type SyncState, type SyncTable } from './records';
import { quietly } from './tracking';
import { LARGEST_SETTING_BYTES, REQUEST_BYTES, REQUEST_RECORDS, type Change, type RefusalCode } from './transport';

/** One record that waits, as it is now. */
export interface Item {
  table: SyncTable;
  key: string;
  base: AnyRecord | null;
  record: AnyRecord | undefined;
}

/** Changes that only make sense together. A request holds each of them whole or not at all. */
export interface Unit {
  /** The record it is about, by which it is named to the learner. */
  table: SyncTable;
  key: string;
  changes: Change[];
  items: Item[];
  bytes: number;
  /** Records the cloud must have before this can arrive. */
  needs: string[];
}

export type WaitingReason = RefusalCode | 'held' | 'depends';
/** What did not go, and why. Everything else did. */
export interface Waiting {
  table: SyncTable;
  key: string;
  reason: WaitingReason;
  /** The word or list it belongs to, as the learner calls it. */
  name: string;
}

export interface Outbox {
  state: SyncState;
  units: Unit[];
  /** Notes with nothing to send: a record that is again what the cloud has, or was made and removed before it ever heard of it. */
  settled: Item[];
  waiting: Waiting[];
}

const encoder = new TextEncoder();
export const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

const HELD_TRACKS = ['to_meaning', 'to_word', 'article'] as const;
const MANY = 1000;
async function recordsOf(db: AppDatabase, table: SyncTable, keys: readonly string[]): Promise<Map<string, AnyRecord>> {
  const store = db.table<AnyRecord>(table);
  const found = keys.length > MANY ? await store.toArray() : (await store.bulkGet(keys.map((key) => primaryKeyOf(table, key)))).filter((record) => record !== undefined);
  return new Map(found.map((record) => [keyOf(table, record as never), record]));
}

/** Everything that waits, read at one moment and put into groups in the order in which it can go. */
export async function readOutbox(db: AppDatabase): Promise<Outbox | null> {
  const read = await db.transaction('r', db.tables, async () => {
    const stored = await db.sync.toArray();
    const state = stored.find((row): row is SyncState => row.key === STATE_KEY);
    if (!state) return null;
    const byTable = new Map<SyncTable, Note[]>(SYNC_TABLES.map((table) => [table, []]));
    for (const row of stored) if (isNote(row)) byTable.get(parseNoteKey(row.key).table)!.push(row);
    const items: Item[] = [];
    for (const table of SYNC_TABLES) {
      const notes = byTable.get(table)!;
      if (!notes.length) continue;
      const records = await recordsOf(db, table, notes.map((note) => parseNoteKey(note.key).key));
      for (const note of notes) {
        const { key } = parseNoteKey(note.key);
        items.push({ table, key, base: note.base, record: records.get(key) });
      }
    }
    const wordIds = new Set(items.flatMap(({ record, base }) => (record && 'wordId' in record ? record.wordId : base && 'wordId' in base ? base.wordId : [])));
    const names = new Map((await db.words.bulkGet([...wordIds])).flatMap((word) => (word ? [[word.id, word.term] as const] : [])));
    return { state, items, held: new Map(stored.filter(isHeld).map((row) => [row.key, row])), names };
  });
  return read && { state: read.state, ...group(read.items, read.held, read.names) };
}

const changeOf = ({ table, key, record }: Item): Change => (record ? ({ table, record } as Change) : { table, key, deleted: true });

function group(items: readonly Item[], held: ReadonlyMap<string, Held>, names: ReadonlyMap<string, string>): Omit<Outbox, 'state'> {
  const byKey = new Map(items.map((item) => [noteKey(item.table, item.key), item]));
  const waiting: Waiting[] = [];
  const settled: Item[] = [];
  const isGone = (table: SyncTable, key: string) => {
    const item = byKey.get(noteKey(table, key));
    return item !== undefined && item.record === undefined;
  };
  const isNew = (table: SyncTable, key: string) => byKey.get(noteKey(table, key))?.base === null;

  // Groups are gathered by a name of their own and put into order at the end.
  const groups = new Map<string, { rank: number; table: SyncTable; key: string; items: Item[]; silent: Item[]; needs: Set<string> }>();
  const into = (name: string, rank: number, table: SyncTable, key: string) => {
    let found = groups.get(name);
    if (!found) groups.set(name, (found = { rank, table, key, items: [], silent: [], needs: new Set() }));
    return found;
  };

  /** Words that pass an identity on to one another go in one request. */
  const partner = new Map<string, string>();
  const root = (id: string): string => (partner.has(id) ? root(partner.get(id)!) : id);
  const identity = (word: Pick<Word, 'language' | 'identityKey'>) => `${word.language}|${word.identityKey}`;
  const changedWords = items.filter((item): item is Item & { record: Word } => item.table === 'words' && item.record !== undefined);
  const givenUp = new Map(changedWords.flatMap(({ key, base, record }) => (base && identity(base as Word) !== identity(record) ? [[identity(base as Word), key] as const] : [])));
  for (const { key, record } of changedWords) {
    const from = givenUp.get(identity(record));
    if (from && root(from) !== root(key)) partner.set(root(key), root(from));
  }

  const isHeldBack = (id: string) => {
    const whole = held.get(heldKey('words', id));
    return whole?.why === 'too_large' || HELD_TRACKS.some((track) => held.get(heldKey('cards', `${id}/${track}`))?.why === 'scheduler');
  };

  for (const item of items) {
    const { table, key, base, record } = item;
    if ((!record && !base) || same(record, base)) {
      settled.push(item);
      continue;
    }
    const link = (record ?? base) as AnyRecord;

    // What hung on something deleted goes with it, and needs no word of its own.
    if (!record) {
      const parent = 'wordId' in link && isGone('words', link.wordId) ? (['words', link.wordId] as const) : 'collectionId' in link && isGone('collections', link.collectionId) ? (['collections', link.collectionId] as const) : table === 'importRows' && isGone('sources', (link as SyncRecords['importRows']).sourceId) ? (['sources', (link as SyncRecords['importRows']).sourceId] as const) : null;
      if (parent) {
        const [parentTable, parentKey] = parent;
        // A collection from a file goes with the file, if both are gone.
        const source = parentTable === 'collections' ? (byKey.get(noteKey('collections', parentKey))?.base as SyncRecords['collections'] | null)?.sourceId : null;
        const owner = source && isGone('sources', source) ? (['sources', source] as const) : parent;
        into(`gone/${owner.join('/')}`, 0, owner[0], owner[1]).silent.push(item);
        continue;
      }
      if (table === 'words' || table === 'sources' || table === 'collections') {
        const source = table === 'collections' ? (base as SyncRecords['collections']).sourceId : null;
        const owner = source && isGone('sources', source) ? (['sources', source] as const) : ([table, key] as const);
        into(`gone/${owner.join('/')}`, 0, owner[0], owner[1]).items.push(item);
        continue;
      }
    }

    if (table === 'cards' || table === 'words' || (table === 'reviewLogs' && (link as SyncRecords['reviewLogs']).mode !== 'practice')) {
      const id = table === 'words' ? key : (link as SyncRecords['cards']).wordId;
      if (isHeldBack(id)) {
        waiting.push({ table, key, reason: 'held', name: names.get(id) ?? '' });
        continue;
      }
      if (table !== 'words' && held.has(heldKey('cards', `${id}/${(link as SyncRecords['cards']).track}`))) {
        waiting.push({ table, key, reason: 'held', name: names.get(id) ?? '' });
        continue;
      }
      const together = into(`word/${root(id)}`, 3, 'words', root(id));
      together.items.push(item);
      continue;
    }

    const rank = table === 'sources' ? 1 : table === 'collections' ? 2 : table === 'meta' ? 5 : 4;
    const own = into(`${table}/${key}`, rank, table, key);
    own.items.push(item);
    if (!record) continue;
    if ('wordId' in link) own.needs.add(noteKey('words', link.wordId));
    if ('collectionId' in link) own.needs.add(noteKey('collections', link.collectionId));
    if ('sourceId' in link && link.sourceId !== null) own.needs.add(noteKey('sources', link.sourceId));
  }

  const units: Unit[] = [];
  for (const { table, key, items: own, silent, needs } of [...groups.values()].sort((a, b) => a.rank - b.rank)) {
    // Deletions first, then what others point at, so a part of a group never points at nothing.
    const sorted = [...own].sort((a, b) => Number(a.record !== undefined) - Number(b.record !== undefined) || SYNC_TABLES.indexOf(a.table) - SYNC_TABLES.indexOf(b.table));
    const changes = sorted.map(changeOf);
    const bytes = bytesOf(changes);
    if (table === 'meta' && bytes > LARGEST_SETTING_BYTES) {
      waiting.push({ table, key, reason: 'too_large', name: key });
      continue;
    }
    units.push({ table, key, changes, items: [...sorted, ...silent], bytes, needs: [...needs].filter((need) => isNew(parseNoteKey(need).table, parseNoteKey(need).key)) });
  }
  // What waits for the learner takes along what cannot arrive without it.
  const missing = new Set(waiting.map((entry) => noteKey(entry.table, entry.key)));
  const ready = units.filter((unit) => {
    if (!unit.needs.some((need) => missing.has(need))) return true;
    waiting.push({ table: unit.table, key: unit.key, reason: 'depends', name: nameOf(unit, names) });
    return false;
  });
  return { units: ready, settled, waiting };
}

export function nameOf(unit: Unit, names: ReadonlyMap<string, string> = new Map()): string {
  for (const { record, base } of unit.items) {
    const about = record ?? base;
    if (!about) continue;
    if ('term' in about) return about.term;
    if ('name' in about) return about.name;
    if ('fileName' in about) return about.fileName;
    if ('wordId' in about && names.has(about.wordId)) return names.get(about.wordId)!;
  }
  return '';
}

/** As many groups as one request takes, in their order. One that is larger goes alone. */
export function parts(units: readonly Unit[]): Unit[][] {
  const out: Unit[][] = [];
  let part: Unit[] = [];
  let [records, bytes] = [0, 0];
  for (const unit of units) {
    if (part.length && (records + unit.changes.length > REQUEST_RECORDS || bytes + unit.bytes > REQUEST_BYTES)) {
      out.push(part);
      part = [];
      [records, bytes] = [0, 0];
    }
    part.push(unit);
    records += unit.changes.length;
    bytes += unit.bytes;
  }
  if (part.length) out.push(part);
  return out;
}

/**
 * The cloud has these as they were sent. Only a record that is still the same is settled; for one that changed
 * meanwhile, what was sent becomes what both agree on, and it waits again.
 */
export async function settle(db: AppDatabase, userId: string, items: readonly Item[], rev: number | null): Promise<boolean> {
  return quietly(db, async () => {
    const state = (await db.sync.get(STATE_KEY)) as SyncState | undefined;
    if (state?.userId !== userId) return false;
    const done: string[] = [];
    const again: Note[] = [];
    for (const table of SYNC_TABLES) {
      const own = items.filter((item) => item.table === table);
      if (!own.length) continue;
      const now = await db.table<AnyRecord>(table).bulkGet(own.map((item) => primaryKeyOf(table, item.key)));
      own.forEach((item, at) => {
        const key = noteKey(table, item.key);
        if (same(now[at], item.record)) done.push(key);
        else again.push({ key, base: item.record ?? null });
      });
    }
    await db.sync.bulkDelete(done);
    await db.sync.bulkPut(again);
    if (rev !== null) await db.sync.put({ ...state, cursor: rev });
    return true;
  });
}
