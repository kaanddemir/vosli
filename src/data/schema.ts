import type { Transaction } from 'dexie';

/**
 * The name is this schema's own. A database an earlier version left under another name is never opened, changed or
 * deleted, and its version numbers cannot be mistaken for these.
 */
export const DB_NAME = 'vosli-data';

export interface Migration {
  version: number;
  stores: Record<string, string | null>;
  upgrade?: (tx: Transaction) => Promise<void> | void;
}

/**
 * Append new versions here and never edit a released one. An upgrade runs in one
 * transaction: if it throws, the database stays at its previous version with data intact.
 * Only what a query uses is indexed. A word's identity and a file's hash are unique within one learning language,
 * so der See or the same PDF can exist in two.
 * An answer has an id of its own, so its history stays one history wherever it is copied, and is read in order of time.
 * An import row has none: its place in the source and the word it became say which it is.
 * `sync` holds the state of synchronization and nothing the learner studies from. It is empty without an account.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    stores: {
      words: '&id, &[language+identityKey], language, updatedAt',
      cards: '[wordId+track]',
      reviewLogs: '&id, wordId, at',
      collections: '&id, kind, position',
      collectionMembers: '[collectionId+wordId], wordId',
      sources: '&id, &[language+fileHash]',
      importRows: '[sourceId+page+rowIndex+wordId], wordId',
      meta: '&key',
      sync: '&key',
    },
  },
];

export const SCHEMA_VERSION = 1;
/** The learner's data, all of it and nothing else: what a backup holds. */
export const TABLE_NAMES = ['words', 'cards', 'reviewLogs', 'collections', 'collectionMembers', 'sources', 'importRows', 'meta'] as const;
export type TableName = (typeof TABLE_NAMES)[number];
