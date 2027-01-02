import type { PullAnswer, PushAnswer, Transport } from '../data/sync/transport';
import { PROJECT_URL, PUBLISHABLE_KEY } from './project';
import { STALE } from './return';
import { readSession, saveSession, type Session } from './session';

/** The only module that talks to Supabase: signing in with Google, the session, and the calls of supabase/migrations. */

export type SignInProblem = 'offline' | 'limit' | 'closed' | 'stale' | 'unverified' | 'other' | 'failed';
export class SignInError extends Error {
  override readonly name = 'SignInError';
  constructor(readonly problem: SignInProblem) {
    super(problem);
  }
}

const TIMEOUT_MS = 20_000;
/** Renewed this long before it runs out, so that it does not do so on the way. */
const EARLY_MS = 60_000;

const PROBLEMS: Readonly<Record<string, SignInProblem>> = {
  over_request_rate_limit: 'limit',
  // The service takes nobody new at the moment.
  signup_disabled: 'closed',
  provider_disabled: 'closed',
  // The way to Google and back took too long, was gone twice, or began in another browser.
  [STALE]: 'stale',
  flow_state_not_found: 'stale',
  flow_state_expired: 'stale',
  flow_state_already_used: 'stale',
  bad_code_verifier: 'stale',
  bad_oauth_state: 'stale',
  provider_email_needs_verification: 'unverified',
};

interface AuthAnswer {
  error_code?: string;
  code?: string | number;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id?: string; email?: string; created_at?: string };
}

const post = (path: string, body: string, { token, type = 'application/json', ...init }: RequestInit & { token?: string; type?: string } = {}): Promise<Response> =>
  fetch(`${PROJECT_URL}${path}`, { method: 'POST', body, credentials: 'omit', referrerPolicy: 'no-referrer', ...init, headers: { apikey: PUBLISHABLE_KEY, 'content-type': type, ...(token ? { authorization: `Bearer ${token}` } : {}) } });

/** An answer of the sign-in service. One that is not its own, as from a gateway, has no code. */
async function auth(path: string, body: object, signal: AbortSignal = AbortSignal.timeout(TIMEOUT_MS)): Promise<{ status: number; code: string; answer: AuthAnswer }> {
  const response = await post(`/auth/v1/${path}`, JSON.stringify(body), { signal });
  const answer = (await response.json().catch(() => ({}))) as AuthAnswer;
  return { status: response.status, code: answer.error_code ?? (typeof answer.code === 'string' ? answer.code : ''), answer };
}

async function signInCall(path: string, body: object): Promise<AuthAnswer> {
  let result: Awaited<ReturnType<typeof auth>>;
  try {
    result = await auth(path, body);
  } catch {
    throw new SignInError('offline');
  }
  const { status, code, answer } = result;
  if (status < 400) return answer;
  throw new SignInError(PROBLEMS[code] ?? (status === 429 ? 'limit' : 'failed'));
}

function sessionFrom({ access_token, refresh_token, expires_in, user }: AuthAnswer): Session | null {
  if (!access_token || !refresh_token || !user?.id || !user.email) return null;
  return { userId: user.id, email: user.email, access: access_token, refresh: refresh_token, expiresAt: Date.now() + (expires_in ?? 3600) * 1000 };
}

/* ---------- Google ---------- */

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');

/**
 * Where to go to sign in with Google. The service's own address only answers with an error page if it cannot do that, so
 * it is asked first, while the learner is still here.
 *
 * Google is asked for the address and nothing else. The service would ask for the name and the picture too, unless `scope`
 * says otherwise. `email` lets Google suggest the account that is meant; it can still be another one.
 */
export async function googleAddress(verifier: string, back: string, email: string | null): Promise<string> {
  let settings: { external?: { google?: boolean } };
  try {
    const response = await fetch(`${PROJECT_URL}/auth/v1/settings`, { headers: { apikey: PUBLISHABLE_KEY }, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    settings = response.ok ? ((await response.json().catch(() => ({}))) as typeof settings) : {};
  } catch {
    throw new SignInError('offline');
  }
  if (!settings.external) throw new SignInError('failed');
  if (!settings.external.google) throw new SignInError('closed');
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const query = new URLSearchParams({ provider: 'google', redirect_to: back, code_challenge: challenge, code_challenge_method: 's256', scope: 'openid email', prompt: 'select_account', ...(email ? { login_hint: email } : {}) });
  return `${PROJECT_URL}/auth/v1/authorize?${query}`;
}

export const newVerifier = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** The session for the code Google's answer came with. Google's own token is in the answer too and is dropped here. */
export async function exchangeCode(code: string, verifier: string, leftAt = Infinity): Promise<{ session: Session; /** The account did not exist before the page left for Google. */ isNew: boolean }> {
  const answer = await signInCall('token?grant_type=pkce', { auth_code: code, code_verifier: verifier });
  const session = sessionFrom(answer);
  if (!session) throw new SignInError('failed');
  // This device's clock may be wrong, so the moment it left is put into the service's time by the token made just now.
  const left = issuedAt(session.access!) - (Date.now() - leftAt);
  return { session, isNew: Date.parse(answer.user?.created_at ?? '') >= left };
}

/** When the service made a token, by its own clock. NaN if it does not say, which is neither before nor after anything. */
function issuedAt(token: string): number {
  try {
    const { iat } = JSON.parse(atob(token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/'))) as { iat?: unknown };
    return typeof iat === 'number' ? iat * 1000 : NaN;
  } catch {
    return NaN;
  }
}

/**
 * Takes back an account that choosing the wrong person at Google has just made. Only for one that is new; if it holds words
 * all the same, it stays. If this fails, an empty account is left over, which harms nobody.
 */
export async function discardNew({ access }: Session): Promise<void> {
  const ask = async (name: string) => (await post(`/rest/v1/rpc/${name}`, '{}', { token: access!, signal: AbortSignal.timeout(TIMEOUT_MS) })).json() as Promise<{ status?: string; words?: number }>;
  try {
    const { status, words } = await ask('account_words');
    if (status === 'ok' && words === 0) await ask('delete_account');
  } catch (error) {
    console.error('An empty account was left over', error);
  }
}

export const problemOfCode = (code: string): SignInProblem => PROBLEMS[code] ?? 'failed';

/** Ends the session at the service too. If it cannot be reached, the tokens are at least gone from this device. */
export async function endSession(access: string | null): Promise<void> {
  if (access) await post('/auth/v1/logout?scope=local', '', { token: access, keepalive: true }).catch(() => undefined);
}

/* ---------- The session ---------- */

/** The service does not know the session any more. Asking again changes nothing. */
class SessionEndedError extends Error {
  constructor(/** The refresh token that no longer works, or null if the session was gone or replaced already. */ readonly refresh: string | null = null) {
    super('The session has ended');
  }
}
/** The service answered, but cannot help now: a gateway, too many requests, or a project beyond its plan. The device is online. */
class ServiceBusyError extends Error {}
const isBusy = (status: number) => status >= 500 || status === 429 || status === 402;
const ENDED: ReadonlySet<string> = new Set(['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found', 'session_expired', 'user_not_found', 'user_banned']);

const isFresh = (session: Session, rejected: string | null) => session.access !== null && session.access !== rejected && session.expiresAt > Date.now() + EARLY_MS;

/** An access token that still holds. One tab at a time renews it for all of them, since each refresh token works once. */
async function freshToken(userId: string, rejected: string | null, signal: AbortSignal): Promise<string> {
  const current = () => {
    const session = readSession();
    if (session?.userId !== userId || !session.refresh) throw new SessionEndedError();
    return session;
  };
  const known = current();
  if (isFresh(known, rejected)) return known.access!;
  const renew = async () => {
    const before = current();
    if (isFresh(before, rejected)) return before.access!;
    const { status, code, answer } = await auth('token?grant_type=refresh_token', { refresh_token: before.refresh }, signal);
    if (ENDED.has(code)) throw new SessionEndedError(before.refresh);
    if (isBusy(status)) throw new ServiceBusyError(`The session was not renewed: ${status}`);
    const next = status < 400 ? sessionFrom(answer) : null;
    if (!next || next.userId !== userId) throw new Error(`The session was not renewed: ${status} ${code}`);
    // Signed out meanwhile, here or in another tab: it does not come back.
    if (current().refresh !== before.refresh) throw new SessionEndedError();
    saveSession(next);
    return next.access!;
  };
  return navigator.locks ? navigator.locks.request('vosli.session', { signal }, renew) : renew();
}

/* ---------- The library ---------- */

type Answer<T> = T | { status: 'signed_out' } | { status: 'code_needed' } | { status: 'no_account' } | { status: 'wait'; reason: 'busy' };

/** One call of the database. Of what does not come from it, only that the service is busy counts as an answer. */
async function call<T extends { status: string }>(userId: string, name: string, body: string, type: string, signal: AbortSignal, onEnded?: (refresh: string | null) => void): Promise<Answer<T>> {
  let rejected: string | null = null;
  try {
    for (;;) {
      const token = await freshToken(userId, rejected, signal);
      const response = await post(`/rest/v1/rpc/${name}`, body, { token, type, signal });
      const answer = (await response.json().catch(() => null)) as T | null;
      if (typeof answer?.status === 'string') return answer;
      if (isBusy(response.status)) throw new ServiceBusyError(`HTTP ${response.status}`);
      // This device's clock may be behind, or the keys have changed. A new token settles both, and is tried once.
      if (response.status !== 401) throw new Error(`HTTP ${response.status}`);
      if (rejected) {
        const session = readSession();
        throw new SessionEndedError(session?.access === token ? session.refresh : null);
      }
      rejected = token;
    }
  } catch (error) {
    if (error instanceof SessionEndedError) {
      onEnded?.(error.refresh);
      return { status: 'signed_out' };
    }
    if (error instanceof ServiceBusyError) return { status: 'wait', reason: 'busy' };
    throw error;
  }
}

export interface Traffic {
  onStart(): void;
  onPulled(answer: PullAnswer): void;
  onPushed(records: number): void;
  /** The service knows this session no more, or null if another has already taken its place. */
  onEnded(refresh: string | null): void;
}

export function transportFor(userId: string, traffic: Traffic): Transport {
  const ask = <T extends { status: string }>(name: string, request: unknown, signal: AbortSignal) => {
    traffic.onStart();
    return call<T>(userId, name, JSON.stringify(request), 'application/octet-stream', signal, traffic.onEnded);
  };
  return {
    userId,
    async pull(request, signal) {
      const answer = (await ask<PullAnswer | { status: 'refused' }>('pull', request, signal)) as PullAnswer | { status: 'refused' };
      if (answer.status === 'refused') throw new Error('The request itself was refused');
      traffic.onPulled(answer);
      return answer;
    },
    async push(request, signal) {
      const answer = (await ask<PushAnswer>('push', request, signal)) as PushAnswer;
      if (answer.status === 'ok') traffic.onPushed(request.changes.length);
      return answer;
    },
  };
}

const simple = <T extends { status: string }>(userId: string, name: string) => call<T>(userId, name, '{}', 'application/json', AbortSignal.timeout(TIMEOUT_MS * 2));

/** How many words the account holds, or null if that cannot be found out now. */
export async function countAccountWords(userId: string): Promise<number | null> {
  try {
    const answer = await simple<{ status: 'ok'; words: number }>(userId, 'account_words');
    return answer.status === 'ok' ? answer.words : null;
  } catch {
    return null;
  }
}

/** Needs a session that was signed in to just now; `again` says that it was too long ago. */
export async function deleteAccount(userId: string): Promise<'done' | 'again' | 'failed'> {
  try {
    const { status } = await simple<{ status: 'ok' }>(userId, 'delete_account');
    // Without a library there is still an account, so only its own word counts.
    return status === 'ok' ? 'done' : status === 'code_needed' ? 'again' : 'failed';
  } catch {
    return 'failed';
  }
}
