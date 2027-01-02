import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_URL } from '../src/account/project';
import { countAccountWords, deleteAccount, discardNew, endSession, exchangeCode, googleAddress, newVerifier, problemOfCode, SignInError, transportFor } from '../src/account/service';
import { clearSession, readSession, saveSession, SESSION_KEY, type Session } from '../src/account/session';

/** What the app says to the service and makes of its answers, without a network. */
interface Asked {
  path: string;
  body: Record<string, unknown>;
  token: string | null;
}
let asked: Asked[];
let answer: (call: Asked) => Response | Promise<Response>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const tokens = (n: number, id = 'user') => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600, user: { id, email: 'a@example.com' } });

beforeEach(() => {
  asked = [];
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    expect(url.startsWith(`${PROJECT_URL}/`)).toBe(true);
    expect(init.credentials).toBe('omit');
    const call = { path: url.slice(PROJECT_URL.length), body: JSON.parse((init.body as string | undefined) || '{}') as Record<string, unknown>, token: headers.authorization?.replace('Bearer ', '') ?? null };
    asked.push(call);
    return answer(call);
  });
});
afterEach(() => vi.unstubAllGlobals());

const signedIn = (change: Partial<Session> = {}) => saveSession({ userId: 'user', email: 'a@example.com', access: 'access-0', refresh: 'refresh-0', expiresAt: Date.now() + 3_600_000, ...change });
const quiet = { onStart() {}, onPulled() {}, onPushed() {}, onEnded() {} };
const pull = (userId = 'user') => transportFor(userId, quiet).pull({ format: 1, after: 0 } as never, new AbortController().signal);
const empty = { status: 'ok', rows: [], rev: 0, more: false, now: 0 };

describe('Google', () => {
  it('is asked for the address alone, by the full page, with half of a secret', async () => {
    answer = () => json(200, { external: { google: true } });
    const verifier = newVerifier();
    expect(verifier).toMatch(/^[\w-]{43}$/u);
    expect(newVerifier()).not.toBe(verifier);
    const url = new URL(await googleAddress(verifier, 'https://vosli.app/app/?lang=de', null));
    expect(url.origin + url.pathname).toBe(`${PROJECT_URL}/auth/v1/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ provider: 'google', redirect_to: 'https://vosli.app/app/?lang=de', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 's256', scope: 'openid email', prompt: 'select_account' });
    expect(url.href).not.toContain(verifier);
    expect(new URL(await googleAddress(verifier, 'https://vosli.app/app/', 'a@example.com')).searchParams.get('login_hint')).toBe('a@example.com');
  });

  it('is not left for when it could only answer with an error page', async () => {
    const problem = () => googleAddress('v', 'https://vosli.app/app/', null).then(String, (error: SignInError) => error.problem);
    answer = () => json(200, { external: { google: false } });
    expect(await problem()).toBe('closed');
    answer = () => new Response('bad gateway', { status: 502 });
    expect(await problem()).toBe('failed');
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await problem()).toBe('offline');
  });

  it('makes one word of each refusal of its code', async () => {
    const problem = () => exchangeCode('code', 'verifier').then(() => null, (error: SignInError) => error.problem);
    for (const [status, body, expected] of [[422, { error_code: 'signup_disabled' }, 'closed'], [429, { error_code: 'over_request_rate_limit' }, 'limit'], [429, {}, 'limit'], [500, {}, 'failed']] as const) {
      answer = () => json(status, body);
      expect(await problem()).toBe(expected);
    }
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await problem()).toBe('offline');
    answer = () => new Response('<html>', { status: 200 });
    expect(await problem()).toBe('failed');
  });

  it('gives a session for its code, and its own token is not kept', async () => {
    answer = () => json(200, { ...tokens(1), provider_token: 'google-token', provider_refresh_token: 'google-refresh' });
    const { session, isNew } = await exchangeCode('code', 'verifier');
    expect(asked).toEqual([{ path: '/auth/v1/token?grant_type=pkce', body: { auth_code: 'code', code_verifier: 'verifier' }, token: null }]);
    expect([JSON.stringify(session).includes('google'), isNew]).toEqual([false, false]);
    for (const code of ['flow_state_not_found', 'flow_state_expired', 'bad_code_verifier']) {
      answer = () => json(400, { error_code: code });
      await expect(exchangeCode('code', 'verifier')).rejects.toMatchObject({ problem: 'stale' });
    }
    expect(['signup_disabled', 'provider_email_needs_verification', 'server_error'].map(problemOfCode)).toEqual(['closed', 'unverified', 'failed']);
  });
});

describe('an account made by the way to Google', () => {
  const MINUTE = 60_000;
  const token = (iat: number) => `x.${Buffer.from(JSON.stringify({ iat: iat / 1000 })).toString('base64url')}.x`;

  it('is told from an older one, also when this device’s clock is wrong', async () => {
    for (const skew of [0, 3 * 60 * MINUTE, -3 * 60 * MINUTE]) {
      const service = Math.floor(Date.now() / 1000) * 1000 + skew;
      const isNew = async (user: object, access_token = token(service)) => {
        answer = () => json(200, { ...tokens(1), access_token, user: { ...tokens(1).user, ...user } });
        return (await exchangeCode('code', 'verifier', Date.now() - MINUTE)).isNew;
      };
      const made = (ago: number) => ({ created_at: new Date(service - ago).toISOString() });
      expect([await isNew(made(MINUTE / 2)), await isNew(made(2 * MINUTE)), await isNew({}), await isNew({ created_at: 'x' }), await isNew(made(0), 'no-token')]).toEqual([true, false, false, false, false]);
    }
  });

  it('is deleted only while it holds no words', async () => {
    const session: Session = { userId: 'new', email: 'b@example.com', access: 'access-new', refresh: 'r', expiresAt: 0 };
    for (const [found, expected] of [[{ status: 'ok', words: 0 }, ['account_words', 'delete_account']], [{ status: 'ok', words: 1 }, ['account_words']], [{ status: 'no_account' }, ['account_words']]] as const) {
      asked = [];
      answer = () => json(200, found);
      await discardNew(session);
      expect(asked.map(({ path, token }) => [path.split('/').at(-1), token])).toEqual(expected.map((name) => [name, 'access-new']));
    }
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(discardNew(session)).resolves.toBeUndefined();
  });
});

describe('the session', () => {
  it('is used while it holds, and renewed once before it runs out', async () => {
    answer = ({ path }) => json(200, path.startsWith('/auth') ? tokens(1) : empty);
    signedIn();
    await pull();
    signedIn({ expiresAt: Date.now() + 30_000 });
    await pull();
    await pull();
    expect(asked.map(({ path, token }) => [path, token])).toEqual([['/rest/v1/rpc/pull', 'access-0'], ['/auth/v1/token?grant_type=refresh_token', null], ['/rest/v1/rpc/pull', 'access-1'], ['/rest/v1/rpc/pull', 'access-1']]);
    expect(readSession()).toMatchObject({ access: 'access-1', refresh: 'refresh-1' });
  });

  it('is renewed after a refusal, and only once', async () => {
    let renewed = 0;
    answer = ({ path }) => (path.startsWith('/auth') ? json(200, tokens(++renewed)) : json(401, { code: 'PGRST301' }));
    signedIn();
    const ended: (string | null)[] = [];
    // The caller learns which session it was, or it would try the same one again without end.
    expect(await transportFor('user', { ...quiet, onEnded: (refresh) => void ended.push(refresh) }).pull({ format: 1, after: 0 } as never, new AbortController().signal)).toEqual({ status: 'signed_out' });
    expect([renewed, ended]).toEqual([1, ['refresh-1']]);
  });

  it('waits for a service that cannot help now, which is not the same as being offline', async () => {
    signedIn();
    // No free connection, a gateway without JSON, and a project beyond its plan.
    for (const failure of [() => json(504, { code: 'PGRST003' }), () => new Response('bad gateway', { status: 502 }), () => json(402, { message: 'exceeded' }), () => json(429, {})]) {
      answer = failure;
      expect(await pull()).toEqual({ status: 'wait', reason: 'busy' });
      expect([await countAccountWords('user'), await deleteAccount('user')]).toEqual([null, 'failed']);
    }
    answer = () => json(404, { code: 'PGRST202' });
    await expect(pull()).rejects.toThrow();
    expect(readSession()?.refresh).toBe('refresh-0');
  });

  it('ends when the service no longer knows it, but not when it only fails', async () => {
    signedIn({ expiresAt: 0 });
    answer = () => json(400, { error_code: 'refresh_token_not_found' });
    expect(await pull()).toEqual({ status: 'signed_out' });
    for (const failure of [json(500, {}), json(429, { error_code: 'over_request_rate_limit' }), new Response('bad gateway', { status: 502 })]) {
      answer = () => failure;
      expect(await pull()).toEqual({ status: 'wait', reason: 'busy' });
    }
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(pull()).rejects.toThrow();
    expect(readSession()?.refresh).toBe('refresh-0');
  });

  it('does not come back when the learner signed out or changed the account during a renewal', async () => {
    for (const meanwhile of [clearSession, () => signedIn({ userId: 'other', refresh: 'refresh-x' })]) {
      signedIn({ expiresAt: 0 });
      answer = () => {
        meanwhile();
        return json(200, tokens(1));
      };
      expect(await pull()).toEqual({ status: 'signed_out' });
      expect(readSession()?.refresh).not.toBe('refresh-1');
    }
  });

  it('never serves one account with the session of another', async () => {
    answer = () => json(200, empty);
    signedIn({ userId: 'other' });
    expect(await pull('user')).toEqual({ status: 'signed_out' });
    expect(asked).toEqual([]);
  });

  it('reads nothing out of a damaged entry', () => {
    for (const text of ['', '{', 'null', '[]', '{"userId":1,"email":"a"}']) {
      localStorage.setItem(SESSION_KEY, text);
      expect(readSession()).toBeNull();
    }
  });
});

describe('the other calls', () => {
  it('say when they cannot know', async () => {
    signedIn();
    answer = () => json(200, { status: 'ok', words: 7 });
    expect([await countAccountWords('user'), await deleteAccount('user')]).toEqual([7, 'done']);
    answer = () => json(403, { status: 'code_needed' });
    expect([await countAccountWords('user'), await deleteAccount('user')]).toEqual([null, 'again']);
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    expect([await countAccountWords('user'), await deleteAccount('user')]).toEqual([null, 'failed']);
    await endSession('access-0');
    asked = [];
    await endSession(null);
    expect(asked).toEqual([]);
  });
});

describe('what the project is meant to have', () => {
  it('is Google as the only way in, open to new accounts', () => {
    const config = readFileSync(new URL('../supabase/config.jsonc', import.meta.url), 'utf8');
    const section = (from: string) => config.slice(config.indexOf(from)).match(/"enabled": (true|false)/u)![1];
    expect([section('    "email": {'), section('      "google": {')]).toEqual(['false', 'true']);
    for (const setting of ['"enable_signup": true', '"site_url": "https://vosli.app/app/"', '"skip_nonce_check": false', '"email_optional": false']) expect(config).toContain(setting);
  });
});
