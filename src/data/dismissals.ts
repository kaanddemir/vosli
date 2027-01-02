import type { AppDatabase } from './db';
import { DISMISSALS_KEY } from './settingKeys';
import { noteUnsaved } from './unsaved';

export { DISMISSALS_KEY };

/** Warnings someone looked at and accepted. They live in meta, so backups keep them and re-imports respect them. */
export async function readDismissals(db: AppDatabase): Promise<ReadonlySet<string>> {
  const entry = await db.meta.get(DISMISSALS_KEY);
  return new Set(Array.isArray(entry?.value) ? (entry.value as unknown[]).filter((item): item is string => typeof item === 'string') : []);
}

/** Runs inside the caller's transaction when there is one. */
export async function addDismissals(db: AppDatabase, keys: readonly string[], now = Date.now()): Promise<void> {
  if (keys.length === 0) return;
  await db.transaction('rw', db.meta, async () => {
    const current = await readDismissals(db);
    if (keys.every((key) => current.has(key))) return;
    await db.meta.put({ key: DISMISSALS_KEY, value: [...new Set([...current, ...keys])] });
    await noteUnsaved(db, now);
  });
}
