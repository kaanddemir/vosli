import { isStorageFull } from '../data/db';
import { t } from '../i18n/strings';

/** What went wrong, and what to do about it where that is known: a full device is something a person can change. */
export const failureText = (message: string, error: unknown): string => (isStorageFull(error) ? `${message} ${t.common.makeRoom}` : message);
