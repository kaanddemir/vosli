import Dexie, { type DBCore, type DBCoreMutateRequest, type DBCoreTable, type DBCoreTransaction } from 'dexie';
import { same } from '../../core/sync/same';
import type { AppDatabase } from '../db';
import { noteKey, STATE_KEY, SYNC_TABLES, SYNCED_SETTINGS, type AnyRecord, type Note, type SyncTable } from './records';

const TRACKED: ReadonlySet<string> = new Set(SYNC_TABLES);
/** Transactions whose writes are not changes of the learner: what synchronization itself applies. */
const quiet = new WeakSet<object>();

const listeners = new Set<() => void>();
/** Hears of every change that waits to be sent, before its transaction ends. Returns how to stop. */
export function onNoted(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const sameKey = (key: unknown) => (Array.isArray(key) ? key.join('/') : String(key));

/**
 * Notes every change to learner data in `sync`, in the transaction of the change, whoever makes it. It works below the
 * tables, so no writer can forget it and a change and its note stand or fall together. A device without an account has
 * no state row, and nothing is noted.
 */
export function noteChanges(db: Dexie): void {
  db.use({
    stack: 'dbcore',
    name: 'sync-notes',
    create(core: DBCore) {
      if (!core.schema.tables.some((table) => table.name === 'sync')) return core;
      /** Asked once in each transaction. */
      const active = new WeakMap<object, Promise<boolean>>();
      const isActive = (trans: DBCoreTransaction): Promise<boolean> => {
        let answer = active.get(trans);
        if (!answer) active.set(trans, (answer = core.table('sync').get({ trans, key: STATE_KEY }).then(Boolean) as Promise<boolean>));
        return answer;
      };
      return {
        ...core,
        transaction: (stores, mode, options) => core.transaction(mode === 'readwrite' && !stores.includes('sync') && stores.some((name) => TRACKED.has(name)) ? [...stores, 'sync'] : stores, mode, options),
        table(name) {
          const table = core.table(name);
          return TRACKED.has(name) ? { ...table, mutate: async (request) => (quiet.has(request.trans) || !(await isActive(request.trans)) ? table.mutate(request) : mutateNoted(core, table, name as SyncTable, request)) } : table;
        },
      };
    },
  });
}

async function mutateNoted(core: DBCore, table: DBCoreTable, name: SyncTable, request: DBCoreMutateRequest) {
  const { trans } = request;
  const { primaryKey } = table.schema;
  let keys: unknown[];
  let next: readonly unknown[] = [];
  if (request.type === 'delete') keys = [...request.keys];
  else if (request.type === 'deleteRange') keys = (await table.query({ trans, values: false, query: { index: primaryKey, range: request.range } })).result;
  else {
    next = request.values;
    keys = next.map((value) => primaryKey.extractKey!(value));
  }

  const [before, known] = await Promise.all([table.getMany({ trans, keys }), core.table('sync').getMany({ trans, keys: keys.map((key) => noteKey(name, sameKey(key))) })]);
  const result = await table.mutate(request);
  const notes = new Map<string, Note>();
  keys.forEach((key, at) => {
    const id = sameKey(key);
    if (known[at] || notes.has(id) || (name === 'meta' && !SYNCED_SETTINGS.has(id))) return;
    if (same(before[at], next[at])) return;
    notes.set(id, { key: noteKey(name, id), base: (before[at] as AnyRecord | undefined) ?? null });
  });
  if (notes.size) await core.table('sync').mutate({ type: 'put', trans, values: [...notes.values()] });
  for (const listener of listeners) listener();
  return result;
}

/** One transaction over everything, whose writes are not noted. Only synchronization, a restore and a reset use it, and each keeps the notes right itself. */
export function quietly<T>(db: AppDatabase, work: () => Promise<T>): Promise<T> {
  return db.transaction('rw', db.tables, () => {
    quiet.add((Dexie.currentTransaction as unknown as { idbtrans: object }).idbtrans);
    return work();
  });
}
