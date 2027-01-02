import { createHash } from 'node:crypto';
import type { BrowserContext, Route } from '@playwright/test';
import { PROJECT_URL } from '../src/account/project';
import type { PullRequest, PushRequest } from '../src/data/sync/transport';
import { uuid } from '../tests/support/ids';
import { SyncServer } from '../tests/support/syncServer';

/**
 * Stands in for the Supabase project in a browser: signing in with Google as its Auth service answers, and the library
 * kept by the same stand-in the engine is tested against. No test ever reaches the real project.
 */
export class Cloud {
  readonly server = new SyncServer();
  /** Every request that reached it, by path. */
  readonly asked: string[] = [];
  /** The network between the browser and the service is down. */
  offline = false;
  /** Nobody new is taken. */
  closed = false;
  /** No access token holds any more, and none is renewed. */
  ended = false;
  /** Held back for this long before each answer about the library. */
  slow = 0;
  failDeletion = false;
  /** Online, but no help now: a gateway without a free connection, or a full database that only gives. */
  busy: 'gateway' | 'full' | 'storage' | null = null;
  /** Google is set up in the project. */
  google = true;
  /** What happens at Google: who is chosen there, or the error that comes back instead. */
  person = 'learner@example.com';
  refusal: Record<string, string> | null = null;
  /** The way back took longer than the service keeps a code. */
  late = false;
  /** What the app asked Google for, each time. */
  readonly visits: URLSearchParams[] = [];
  /** When each session was signed in to. Renewing it changes nothing. */
  readonly #signedIn = new Map<string, number>();
  /** Taken from the signing-in of every session, as if it was longer ago. */
  ago = 0;
  readonly #flows = new Map<string, { email: string; challenge: string }>();
  readonly #users = new Map<string, string>();
  readonly #tokens = new Map<string, string>();
  #count = 0;

  async open(context: BrowserContext): Promise<this> {
    await context.route(`${PROJECT_URL}/**`, (route) => this.#answer(route));
    return this;
  }

  idOf(email: string): string {
    if (!this.#users.has(email)) this.#users.set(email, uuid(`user${this.#users.size}`));
    return this.#users.get(email)!;
  }

  /** The account is gone, as when another device deleted it. */
  remove(email: string): void {
    this.server.accounts.delete(this.idOf(email));
  }

  #session(email: string, signedIn = Date.now()) {
    const [access, refresh] = [`access-${++this.#count}`, `refresh-${this.#count}`];
    this.#signedIn.set(access, signedIn);
    this.#signedIn.set(refresh, signedIn);
    this.#tokens.set(access, email);
    this.#tokens.set(refresh, email);
    return { access_token: access, refresh_token: refresh, expires_in: 3600, user: { id: this.idOf(email), email } };
  }

  /** The way through the service to Google and back, in one step: the page leaves and comes back with an answer. */
  async #google(route: Route, url: URL): Promise<void> {
    this.visits.push(url.searchParams);
    const back = new URL(url.searchParams.get('redirect_to')!);
    const refusal = this.refusal ?? (this.closed && !this.#users.has(this.person) ? { error: 'access_denied', error_code: 'signup_disabled', error_description: 'Signups not allowed for this instance' } : null);
    if (refusal) {
      for (const [name, value] of Object.entries(refusal)) back.searchParams.set(name, value);
      back.hash = `${new URLSearchParams(refusal)}&sb=`;
    } else {
      const code = uuid(`flow${++this.#count}`);
      this.#flows.set(code, { email: this.person, challenge: url.searchParams.get('code_challenge')! });
      back.searchParams.set('code', code);
    }
    // A page that goes on by itself, since WebKit takes no redirect from a test.
    await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(back.href)})</script>` });
  }

  async #answer(route: Route): Promise<void> {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': 'GET, POST' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/authorize') return this.#google(route, url);
    this.asked.push(url.pathname);
    if (this.offline) return route.abort('internetdisconnected');
    const json = (status: number, body: unknown) => route.fulfill({ status, headers, json: body });
    const body = JSON.parse(request.postData() || '{}') as Record<string, never>;
    const refuse = (status: number, error_code: string) => json(status, { code: status, error_code });
    if (url.pathname === '/auth/v1/settings') return json(200, { external: { google: this.google, email: false }, disable_signup: this.closed });
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
      const flow = this.#flows.get(body.auth_code!);
      if (!flow) return refuse(404, 'flow_state_not_found');
      if (this.late) return refuse(422, 'flow_state_expired');
      if (createHash('sha256').update(body.code_verifier!).digest('base64url') !== flow.challenge) return refuse(400, 'bad_code_verifier');
      this.#flows.delete(body.auth_code!);
      this.ended = false;
      this.server.account(this.idOf(flow.email));
      return json(200, { ...this.#session(flow.email), provider_token: 'google-token' });
    }
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers });
    const token: string = url.pathname === '/auth/v1/token' ? body.refresh_token! : (request.headers().authorization ?? '').replace('Bearer ', '');
    const email = this.#tokens.get(token);
    if (url.pathname === '/auth/v1/token') return this.ended || !email ? refuse(400, 'refresh_token_not_found') : json(200, this.#session(email, this.#signedIn.get(token)));
    if (this.ended || !email) return json(401, { code: 'PGRST301' });
    if (this.slow) await new Promise((resolve) => setTimeout(resolve, this.slow));
    const user = this.idOf(email);
    if (this.busy === 'gateway') return json(504, { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' });
    this.server.now = Date.now();
    this.server.isFull = this.busy === 'full';
    this.server.storage = this.busy === 'storage' ? 1 : Infinity;
    const known = this.server.accounts.has(user);
    switch (url.pathname.replace('/rest/v1/rpc/', '')) {
      case 'pull':
        return json(200, this.server.pull(user, body as unknown as PullRequest));
      case 'push':
        return json(200, this.server.push(user, body as unknown as PushRequest));
      case 'account_words':
        return known ? json(200, { status: 'ok', words: [...this.server.dump(user).keys()].filter((key) => key.startsWith('words/')).length }) : json(404, { status: 'no_account' });
      case 'delete_account':
        if (this.failDeletion) return json(500, {});
        if (Date.now() - this.#signedIn.get(token)! + this.ago > 600_000) return json(403, { status: 'code_needed' });
        this.server.accounts.delete(user);
        this.#users.delete(email);
        return json(200, { status: 'ok' });
      default:
        return json(404, {});
    }
  }
}
