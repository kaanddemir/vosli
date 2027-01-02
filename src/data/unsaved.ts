import type { AppDatabase } from './db';

/**
 * When the oldest change that no backup holds was made. Most changes leave their own time in their record; a removal,
 * a new name or a second edit does not, so those are noted here. A note no later than the last backup is settled by
 * it, so nothing ever has to clear one, and a backup or restore needs to know nothing about it. One noted while the clock was
 * set ahead gives way to an earlier one, or it would hide every change until then.
 */
export const UNSAVED_KEY = 'unsavedSince';
export const LAST_BACKUP_KEY = 'lastBackupAt';

const timeIn = async (db: AppDatabase, key: string): Promise<number | null> => {
  const value = (await db.meta.get(key))?.value;
  return typeof value === 'number' ? value : null;
};

export const getLastBackupAt = (db: AppDatabase): Promise<number | null> => timeIn(db, LAST_BACKUP_KEY);

export const getUnsavedSince = (db: AppDatabase): Promise<number | null> => timeIn(db, UNSAVED_KEY);

/** Runs inside the change's own transaction, which must include meta, so the note and the change stand or fall together. */
export async function noteUnsaved(db: AppDatabase, at: number): Promise<void> {
  const [noted, lastBackupAt] = await Promise.all([getUnsavedSince(db), getLastBackupAt(db)]);
  if (noted === null || noted > at || (lastBackupAt !== null && noted <= lastBackupAt)) await db.meta.put({ key: UNSAVED_KEY, value: at });
}
