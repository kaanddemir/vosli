import { useEffect, useState } from 'preact/hooks';
import { accountState, onAccountChange, type AccountState } from '../account/state';
import { formatDateTime } from '../i18n/format';
import { t } from '../i18n/strings';

export function useAccount(): AccountState {
  const [state, setState] = useState(accountState);
  useEffect(() => {
    setState(accountState());
    return onAccountChange(() => setState(accountState()));
  }, []);
  return state;
}

/** This device and an account belong together, so replacing everything here is a question of where. */
export const isConnected = ({ email, status, other }: AccountState): boolean => email !== null && status !== 'choice' && !other;

/** How synchronization goes, in one line. */
export function syncText({ status, unsent, progress, resumesAt }: AccountState): string {
  if (progress) return progress.way === 'down' ? t.account.down : t.account.up;
  if (status === 'device') return `${t.account.status.device} ${t.common.makeRoom}`;
  if (status === 'usage' && resumesAt) return t.account.usageUntil(formatDateTime(resumesAt));
  return status === 'done' && unsent > 0 ? t.account.waitingChanges(unsent) : t.account.status[status];
}

/** Synchronization stopped, and only the learner can make it go on. */
export const isStopped = ({ email, status }: AccountState): boolean => email !== null && ['expired', 'update', 'trouble', 'device', 'storage'].includes(status);

/** What only the learner can settle, in a few words, or null. What continues by itself is not worth a word outside the account screen. */
export function reminderText(account: AccountState): string | null {
  const { email, status, held, waiting, gone } = account;
  if (gone) return t.account.goneTitle;
  if (!email) return null;
  if (status === 'expired' || status === 'update') return t.account.status[status];
  if (status === 'storage' || status === 'trouble' || status === 'device') return t.account.reminders[status];
  if (held.some(({ why }) => why === 'deleted' || why === 'card')) return t.account.reminders.held;
  return waiting.length > 0 ? t.account.reminders.waiting : null;
}
