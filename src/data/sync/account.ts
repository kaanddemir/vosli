import type { AppDatabase } from '../db';
import { HELD, isHeld, isNote, keyOf, noteKey, STATE_KEY, SYNC_TABLES, SYNCED_SETTINGS, type AnyRecord, type Held, type Note, type SyncState } from './records';
import { same } from '../../core/sync/same';
import { quietly } from './tracking';

/** This device already belongs to an account. Its words never reach another without the learner's choice. */
export class OtherAccountError extends Error {
  override readonly name = 'OtherAccountError';
}

export const readState = async (db: AppDatabase): Promise<SyncState | null> => ((await db.sync.get(STATE_KEY)) as SyncState | undefined) ?? null;

const isSynced = (table: string, key: string) => table !== 'meta' || SYNCED_SETTINGS.has(key);

/**
 * Begins the first synchronization with an account. 'join' adds what is here to what the account holds. 'replace'
 * lets the account's take its place, but only once all of it has arrived; until then everything here stays.
 */
export async function connect(db: AppDatabase, userId: string, how: 'join' | 'replace'): Promise<void> {
  await quietly(db, async () => {
    if (await readState(db)) throw new OtherAccountError();
    await db.sync.put({ key: STATE_KEY, userId, cursor: 0, syncedAt: null, ...(how === 'replace' ? { replace: true } : {}) });
    if (how === 'replace') return;
    for (const table of SYNC_TABLES) {
      const records = await db.table<AnyRecord>(table).toArray();
      await db.sync.bulkPut(records.map((record) => keyOf(table, record as never)).filter((key) => isSynced(table, key)).map((key): Note => ({ key: noteKey(table, key), base: null })));
    }
  });
}

/** Inside a quiet transaction. Held copies stay until the learner has decided about them. */
async function forgetAccount(db: AppDatabase): Promise<void> {
  await db.sync.filter((row) => !isHeld(row)).delete();
}

/** The device works without an account from here on. Its words stay. */
export const emptySync = (db: AppDatabase): Promise<void> => quietly(db, () => forgetAccount(db));

/** Signing out: the words stay on this device, or go from it alone. Neither is ever sent as a deletion. */
export async function disconnect(db: AppDatabase, words: 'keep' | 'remove'): Promise<void> {
  if (words === 'keep') return emptySync(db);
  await quietly(db, async () => {
    for (const table of SYNC_TABLES) if (table !== 'meta') await db.table(table).clear();
    await db.meta.bulkDelete([...SYNCED_SETTINGS]);
    await db.sync.clear();
  });
}

/** Turns requests off or on again. Changes are noted all the while. */
export async function setPaused(db: AppDatabase, paused: boolean): Promise<void> {
  await db.transaction('rw', db.sync, async () => {
    const state = await readState(db);
    if (!state) return;
    const { paused: _, ...rest } = state;
    await db.sync.put(paused ? { ...rest, paused: true } : rest);
  });
}

export interface Unsent {
  /** Records with a change the account does not have. */
  changes: number;
  /** What waits for the learner. */
  held: Held[];
}

/** What signing out would leave behind, so it can be named first. */
export async function readUnsent(db: AppDatabase): Promise<Unsent> {
  const rows = await db.sync.toArray();
  return { changes: rows.filter(isNote).length, held: rows.filter(isHeld) };
}

/** All that is synchronized, by its note key: what a restore or a reset is compared with. */
export async function readSynced(db: AppDatabase): Promise<Map<string, AnyRecord>> {
  const all = new Map<string, AnyRecord>();
  for (const table of SYNC_TABLES) {
    for (const record of await db.table<AnyRecord>(table).toArray()) {
      const key = keyOf(table, record as never);
      if (isSynced(table, key)) all.set(noteKey(table, key), record);
    }
  }
  return all;
}

/**
 * After everything on the device was replaced, inside the same quiet transaction. On this device alone, it no longer
 * belongs to the account, which keeps what it has. For the account too, every difference becomes an ordinary change,
 * and what is missing a deletion.
 */
export async function noteReplaced(db: AppDatabase, before: ReadonlyMap<string, AnyRecord> | null): Promise<void> {
  // A schedule or a version to choose between is no longer there. A word kept from a deletion still is.
  await db.sync.where('key').startsWith(HELD).filter((row) => isHeld(row) && row.why !== 'deleted').delete();
  if (!before) return forgetAccount(db);
  const notes = new Map((await db.sync.toArray()).filter(isNote).map((note) => [note.key, note]));
  const after = await readSynced(db);
  const [put, drop]: [Note[], string[]] = [[], []];
  for (const key of new Set([...before.keys(), ...after.keys(), ...notes.keys()])) {
    const known = notes.get(key);
    const base = known ? known.base : (before.get(key) ?? null);
    if (base !== null && same(base, after.get(key))) {
      if (known) drop.push(key);
    } else if (!known) put.push({ key, base });
  }
  await db.sync.bulkDelete(drop);
  await db.sync.bulkPut(put);
}
