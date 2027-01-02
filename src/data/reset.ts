import type { AppDatabase } from './db';
import { TABLE_NAMES } from './schema';
import { noteReplaced, readSynced } from './sync/account';
import { quietly } from './sync/tracking';

const PREFIX = 'vosli.';
const NOTICE_KEY = `${PREFIX}reset-notice`;
const CHANNEL = `${PREFIX}reset`;
/** A tab hears its own broadcast, and must not clear the notice it just left for itself. */
const TAB = Math.random().toString(36);

/** How a fresh start went, shown once on Home: a reset that cleared everything or almost, a restored backup, or repaired dates. */
export type ResetNotice = 'complete' | 'partial' | 'restored' | 'repaired';

/** Only this app's keys: the origin's storage can be shared with other apps, and the offline files stay untouched. */
function clearStorage(storage: () => Storage, keep: readonly string[] = []): boolean {
  try {
    const area = storage();
    const keys = Array.from({ length: area.length }, (_, i) => area.key(i)).filter((key): key is string => key?.startsWith(PREFIX) === true && !keep.includes(key));
    for (const key of keys) area.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Empties the database in one transaction, so a failure throws with every record still in place. Settings
 * are cleared only after that. If they fail, the learning data is already gone, so the result says so.
 * `keep` names saved settings that survive, such as the interface language, so the fresh start is still
 * in a language the learner reads. With an account, only this device is emptied and leaves the account; for the
 * `account` too, what is gone is noted as deleted there.
 */
export async function resetAllData(db: AppDatabase, keep: readonly string[] = [], scope: 'device' | 'account' = 'device'): Promise<ResetNotice> {
  await quietly(db, async () => {
    const before = scope === 'account' ? await readSynced(db) : null;
    await Promise.all(TABLE_NAMES.map((table) => db.table(table).clear()));
    if (before) await noteReplaced(db, before);
    else await db.sync.clear();
  });
  const local = clearStorage(() => localStorage, keep);
  const session = clearStorage(() => sessionStorage);
  announce();
  return local && session ? 'complete' : 'partial';
}

function announce(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(TAB);
  channel.close();
}

/**
 * After a backup replaced every record. A practice round, card session, test or review saved in this tab points at
 * records that are gone, or now mean something else, so they go; settings stay. Other tabs start over, as after a
 * reset. The caller then reloads this tab.
 */
export function afterDataReplaced(): void {
  clearStorage(() => sessionStorage);
  announce();
}

/** Another open tab holds screens and a session built on the old data, so it starts over too. */
export function reloadWhenResetElsewhere(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    if (event.data === TAB) return;
    clearStorage(() => sessionStorage);
    location.reload();
  };
  return () => channel.close();
}

export function saveResetNotice(notice: ResetNotice): void {
  try {
    sessionStorage.setItem(NOTICE_KEY, notice);
  } catch {
    /* The empty Home screen still shows the result. */
  }
}

/** Shown once, on the Home screen the reset lands on. */
export function takeResetNotice(): ResetNotice | null {
  try {
    const notice = sessionStorage.getItem(NOTICE_KEY);
    sessionStorage.removeItem(NOTICE_KEY);
    return notice === 'complete' || notice === 'partial' || notice === 'restored' || notice === 'repaired' ? notice : null;
  } catch {
    return null;
  }
}
