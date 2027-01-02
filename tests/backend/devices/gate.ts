import { createHash, randomUUID } from 'node:crypto';
import type { BrowserContext, Route } from '@playwright/test';
import { PROJECT_URL } from '../../../src/account/project';
import { admin, newAccount, tokenOf, type Local } from '../local';

interface SignedIn {
  id: string;
  email: string;
  /** When the person signed in, in seconds. Renewing the session does not change it. */
  at: number;
  refresh: string;
  /** The token before. The service still takes it, or a page closed while renewing would lose the session. */
  previous: string;
}

/**
 * Between the browsers and the database. Google and the sign-in service are imitated, with sessions signed as the real
 * ones are. Every call of the library goes on unchanged to PostgREST and PostgreSQL, which check the session and answer.
 */
export class Gate {
  /** Who is chosen at Google. Each one is an account of its own. */
  person = '';
  /** Calls of the library that arrived, with the status they were answered with. */
  readonly calls: { name: string; status: number }[] = [];
  /** Every request to the project, of whatever kind. */
  asked = 0;
  renewals = 0;
  /** How often someone came through Google. */
  visits = 0;
  /** Seconds a new access token holds. */
  life = 3600;
  /** This many of the next tokens have run out by the database's clock, though the app is told an hour. */
  late = 0;
  readonly #ids = new Map<string, string>();
  /** When each account was made. */
  readonly #made = new Map<string, number>();
  readonly #flows = new Map<string, { email: string; challenge: string }>();
  readonly #sessions = new Set<SignedIn>();

  constructor(readonly local: Local) {}

  async open(context: BrowserContext): Promise<void> {
    await context.route(`${PROJECT_URL}/**`, (route) => this.#answer(route));
  }
  idOf = (email: string): string => this.#ids.get(email)!;

  /** The person signed in this long ago, as if the page had stayed open since. */
  age(email: string, seconds: number): void {
    for (const session of this.#sessions) if (session.email === email) session.at -= seconds;
  }
  /** The service ends every session of a person. */
  end(email: string): void {
    for (const session of this.#sessions) if (session.email === email) this.#sessions.delete(session);
  }

  #answerOf(session: SignedIn) {
    const now = Math.floor(Date.now() / 1000);
    const isLate = this.late > 0 && this.late-- > 0;
    [session.previous, session.refresh] = [session.refresh, randomUUID()];
    const access_token = tokenOf(session.id, { email: session.email, exp: now + (isLate ? -120 : this.life), iat: now, amr: [{ method: 'oauth', timestamp: session.at }] });
    return { access_token, refresh_token: session.refresh, expires_in: isLate ? 3600 : this.life, user: { id: session.id, email: session.email, created_at: new Date(this.#made.get(session.id)!).toISOString() } };
  }

  async #answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': 'GET, POST', 'access-control-expose-headers': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    this.asked++;
    const json = (status: number, body: unknown) => route.fulfill({ status, headers, json: body });
    const refuse = (status: number, error_code: string) => json(status, { code: status, error_code });
    if (url.pathname === '/auth/v1/settings') return json(200, { external: { google: true, email: false }, disable_signup: false });
    if (url.pathname === '/auth/v1/authorize') {
      this.visits++;
      const back = new URL(url.searchParams.get('redirect_to')!);
      const code = randomUUID();
      this.#flows.set(code, { email: this.person, challenge: url.searchParams.get('code_challenge')! });
      back.searchParams.set('code', code);
      return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(back.href)})</script>` });
    }
    if (url.pathname === '/auth/v1/logout') {
      const { sub } = JSON.parse(Buffer.from(request.headers().authorization!.split('.')[1]!, 'base64url').toString()) as { sub: string };
      for (const session of this.#sessions) if (session.id === sub && this.#last.get(session) === request.headers().authorization) this.#sessions.delete(session);
      return route.fulfill({ status: 204, headers });
    }
    if (url.pathname === '/auth/v1/token') {
      const body = request.postDataJSON() as Record<string, string>;
      if (url.searchParams.get('grant_type') === 'pkce') {
        const flow = this.#flows.get(body.auth_code!);
        if (!flow) return refuse(404, 'flow_state_not_found');
        if (createHash('sha256').update(body.code_verifier!).digest('base64url') !== flow.challenge) return refuse(400, 'bad_code_verifier');
        this.#flows.delete(body.auth_code!);
        if (!this.#ids.has(flow.email) || !(await this.exists(flow.email))) {
          const id = await newAccount(this.local);
          this.#ids.set(flow.email, id);
          this.#made.set(id, Date.now());
        }
        const session: SignedIn = { id: this.idOf(flow.email), email: flow.email, at: Math.floor(Date.now() / 1000), refresh: '', previous: '' };
        this.#sessions.add(session);
        return json(200, this.#keep(session));
      }
      const session = [...this.#sessions].find(({ refresh, previous }) => body.refresh_token === refresh || body.refresh_token === previous);
      // The sessions of an account go with it.
      if (!session || !(await this.exists(session.email, session.id))) return refuse(400, 'refresh_token_not_found');
      this.renewals++;
      return json(200, this.#keep(session));
    }
    const answer = await fetch(`${this.local.url}/${url.pathname.replace('/rest/v1/', '')}`, {
      method: request.method(),
      body: request.postDataBuffer() as Buffer<ArrayBuffer>,
      headers: { 'content-type': request.headers()['content-type']!, authorization: request.headers().authorization! },
    });
    const body = Buffer.from(await answer.arrayBuffer());
    this.calls.push({ name: url.pathname.split('/').at(-1)!, status: answer.status });
    const passed = ['content-type', 'retry-after'].flatMap((name) => (answer.headers.has(name) ? [[name, answer.headers.get(name)!]] : []));
    // A page that has closed meanwhile takes no answer.
    await route.fulfill({ status: answer.status, headers: { ...headers, ...Object.fromEntries(passed) }, body }).catch(() => undefined);
  }

  /** The access token each session was last given, by which signing out finds it. */
  readonly #last = new Map<SignedIn, string>();
  #keep(session: SignedIn) {
    const answer = this.#answerOf(session);
    this.#last.set(session, `Bearer ${answer.access_token}`);
    return answer;
  }

  async exists(email: string, id = this.idOf(email)): Promise<boolean> {
    return (await admin(this.local, `select count(*) from auth.users where id = '${id}'`)) === '1';
  }
}
