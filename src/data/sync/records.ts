import { DAILY_GOAL_KEY, DISMISSALS_KEY, GOAL_HISTORY_KEY } from '../settingKeys';
import type { Card, Collection, CollectionMember, ImportRow, MetaEntry, ReviewLog, Source, Word } from '../types';

/** The records that are synchronized, by table. `meta` holds a few settings of the learner and more of the device. */
export interface SyncRecords {
  sources: Source;
  words: Word;
  collections: Collection;
  collectionMembers: CollectionMember;
  importRows: ImportRow;
  cards: Card;
  reviewLogs: ReviewLog;
  meta: MetaEntry;
}
export type SyncTable = keyof SyncRecords;
export type AnyRecord = SyncRecords[SyncTable];

/** A record comes after everything it points at. */
export const SYNC_TABLES = ['sources', 'words', 'collections', 'collectionMembers', 'importRows', 'cards', 'reviewLogs', 'meta'] as const satisfies readonly SyncTable[];
/** The settings that belong to the learner. Every other key of `meta` is about this device. */
export const SYNCED_SETTINGS: ReadonlySet<string> = new Set([DAILY_GOAL_KEY, GOAL_HISTORY_KEY, DISMISSALS_KEY]);

const KEYS: { [T in SyncTable]: (record: SyncRecords[T]) => string } = {
  sources: ({ id }) => id,
  words: ({ id }) => id,
  collections: ({ id }) => id,
  collectionMembers: ({ collectionId, wordId }) => `${collectionId}/${wordId}`,
  importRows: ({ sourceId, page, rowIndex, wordId }) => `${sourceId}/${page}/${rowIndex}/${wordId}`,
  cards: ({ wordId, track }) => `${wordId}/${track}`,
  reviewLogs: ({ id }) => id,
  meta: ({ key }) => key,
};
export const keyOf = <T extends SyncTable>(table: T, record: SyncRecords[T]): string => KEYS[table](record);

/** The key by which the database finds a record. */
export function primaryKeyOf(table: SyncTable, key: string): string | (string | number)[] {
  const parts = key.split('/');
  if (table === 'importRows') return [parts[0]!, Number(parts[1]), Number(parts[2]), parts[3]!];
  return table === 'cards' || table === 'collectionMembers' ? parts : key;
}

/** What waits to be sent: the record before its first unsent change, or null if the cloud never had it. */
export interface Note {
  key: string;
  base: AnyRecord | null;
}

export interface SyncState {
  key: 'state';
  userId: string;
  /** The last revision of the account this device has seen. */
  cursor: number;
  /** When everything was last in step. Null until the first synchronization is complete. */
  syncedAt: number | null;
  /** The learner turned synchronization off. Changes are still noted. */
  paused?: true;
  /** What the account holds takes the place of what is here, once all of it has arrived. */
  replace?: true;
}

/** A word that was deleted elsewhere, with what would have been lost. */
export interface HeldWord {
  key: string;
  why: 'deleted';
  word: Word;
  cards: Card[];
  reviewLogs: ReviewLog[];
  members: CollectionMember[];
  importRows: ImportRow[];
}
/** The account's version of a word that no longer fits into one record with this device's. */
export interface HeldVersion {
  key: string;
  why: 'too_large';
  word: Word;
}
/** The account's card, where two schedules could not be reconciled, or not by this version of the app. */
export interface HeldCard {
  key: string;
  why: 'card' | 'scheduler';
  card: Card | null;
}
export type Held = HeldWord | HeldVersion | HeldCard;

export type SyncRow = SyncState | Note | Held;

export const STATE_KEY = 'state';
export const HELD = 'held/';
export const noteKey = (table: SyncTable, key: string): string => `${table}/${key}`;
export const heldKey = (table: 'words' | 'cards', key: string): string => `${HELD}${table}/${key}`;
export const isHeld = (row: SyncRow): row is Held => row.key.startsWith(HELD);
export const isNote = (row: SyncRow): row is Note => row.key !== STATE_KEY && !isHeld(row);

export function parseNoteKey(key: string): { table: SyncTable; key: string } {
  const at = key.indexOf('/');
  return { table: key.slice(0, at) as SyncTable, key: key.slice(at + 1) };
}
