/**
 * The way to Google and back leaves the page, so what was begun is kept in local storage until then: an installed app may
 * come back in another window than it left from. Loaded without an account too, since the start of the app has to know
 * whether it is such a return. It makes no request.
 */
export type Purpose = 'signIn' | 'delete';
interface Pending {
  purpose: Purpose;
  /** Whom to expect back. Only with 'delete'. */
  userId: string | null;
  /** The secret half of PKCE: without it, a code from the address is worth nothing. */
  verifier: string;
  at: number;
}
export interface Returned {
  purpose: Purpose;
  userId: string | null;
  verifier: string;
  /** When the page left, by this device's clock. */
  at: number;
  code: string | null;
  /** What the service said instead of a code. Empty if the learner turned back. */
  error: string;
}

const KEY = 'vosli.sign-in-google';
/** Long enough to find a password, too short to be of use to whoever comes next. */
const LASTS_MS = 15 * 60_000;
const OURS = ['code', 'error', 'error_code', 'error_description', 'sb'];
/** This page has nothing that belongs to the address it came back with. */
export const STALE = 'stale';

/** Throws where nothing can be stored: the way back would lead nowhere. */
export const savePending = (pending: Pending): void => localStorage.setItem(KEY, JSON.stringify(pending));

function takePending(): Pending | null {
  try {
    const { purpose, userId, verifier, at } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Pending>;
    localStorage.removeItem(KEY);
    const age = Date.now() - Number(at);
    if ((purpose !== 'signIn' && purpose !== 'delete') || typeof verifier !== 'string' || !(age >= 0 && age < LASTS_MS)) return null;
    return { purpose, verifier, userId: typeof userId === 'string' ? userId : null, at: Number(at) };
  } catch {
    return null;
  }
}

let returned: Returned | null = null;

/** Reads the address before anything else does, and leaves neither the code nor an error in it or in the history. */
export function readReturn(): void {
  const url = new URL(location.href);
  const [code, error] = [url.searchParams.get('code'), url.searchParams.get('error')];
  if (code === null && error === null) return;
  const errorCode = url.searchParams.get('error_code');
  for (const name of OURS) url.searchParams.delete(name);
  // Errors come a second time after the #, where the screens have their addresses.
  url.hash = '#/settings/account';
  history.replaceState(null, '', url);
  const pending = takePending();
  if (!pending) returned = { purpose: 'signIn', userId: null, verifier: '', at: 0, code: null, error: STALE };
  else returned = { purpose: pending.purpose, userId: pending.userId, verifier: pending.verifier, at: pending.at, code: error === null ? code : null, error: error === null ? '' : errorCode || (error === 'access_denied' ? '' : error) };
}

/** What the page came back for, until the dialog for it takes it over. */
export const returnedFor = (): Purpose | null => returned?.purpose ?? null;

/** Once, since a code works once. */
export function claimReturn(purpose: Purpose): Returned | null {
  if (returned?.purpose !== purpose) return null;
  const claimed = returned;
  returned = null;
  return claimed;
}
