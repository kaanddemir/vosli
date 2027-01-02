const pad = (value: number) => String(value).padStart(2, '0');

/** 2026-11-25-10-30, in the device's own time zone like every date the app shows. */
const stampOf = (ms: number): string => {
  const at = new Date(ms);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}-${pad(at.getMinutes())}`;
};

/** Why a backup was made: the learner asked for it, or a restore or a repair of dates is about to change what it holds. */
export type BackupReason = 'manual' | 'before-restore' | 'before-repair';

/**
 * The same in every interface language, so backups stay together and sort by time. The kind stands before the date, where
 * a shortened name still shows it. A restore never looks at the name, so files with older names keep working.
 */
export const backupFileName = (ms: number, reason: BackupReason): string => `vosli-backup-${reason === 'manual' ? '' : `${reason}-`}${stampOf(ms)}.json`;
