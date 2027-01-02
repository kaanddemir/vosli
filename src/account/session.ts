/**
 * Who is signed in on this device, in local storage. Without an account there is no entry. Both tokens are null once the
 * service no longer knows the session: the address stays, so the learner sees which account it was.
 */
export interface Session {
  userId: string;
  email: string;
  access: string | null;
  refresh: string | null;
  /** When the access token runs out, by this device's clock. */
  expiresAt: number;
}

export const SESSION_KEY = 'vosli.account';

export function readSession(): Session | null {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Partial<Session> | null;
    if (!value || typeof value.userId !== 'string' || typeof value.email !== 'string') return null;
    const [access, refresh] = [value.access, value.refresh].map((token) => (typeof token === 'string' ? token : null)) as [string | null, string | null];
    return { userId: value.userId, email: value.email, access, refresh, expiresAt: Number(value.expiresAt) || 0 };
  } catch {
    return null;
  }
}

const GONE_KEY = 'vosli.account-gone';
/** The account was deleted, here or on another device. Kept until the learner has seen it: only that it happened, not whose it was. */
export function readGone(): boolean {
  try {
    return localStorage.getItem(GONE_KEY) !== null;
  } catch {
    return false;
  }
}
export function saveGone(gone: boolean): void {
  try {
    if (gone) localStorage.setItem(GONE_KEY, '1');
    else localStorage.removeItem(GONE_KEY);
  } catch {
    // It is still said until the app closes.
  }
}

/** Throws where nothing can be stored: a session that is gone with the next start would only confuse. */
export const saveSession = (session: Session): void => localStorage.setItem(SESSION_KEY, JSON.stringify(session));

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing could be stored either.
  }
}
