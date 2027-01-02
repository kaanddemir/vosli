import { backupFileName, type BackupReason } from '../core/backupName';
import { DamagedBackupError, exportBackupText } from '../data/backup';
import type { AppDatabase } from '../data/db';

function downloadText(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Saves the file. False when it holds damaged records: it is saved all the same, but is no backup to count on. */
export async function saveBackup(db: AppDatabase, now: number, reason: BackupReason): Promise<boolean> {
  const fileName = backupFileName(now, reason);
  try {
    downloadText(await exportBackupText(db, now), fileName);
    return true;
  } catch (error) {
    if (!(error instanceof DamagedBackupError)) throw error;
    console.warn('Backup cannot be restored', error.errors);
    downloadText(error.text, fileName);
    return false;
  }
}
