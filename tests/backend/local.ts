import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

/**
 * PostgreSQL 17 and PostgREST as a Supabase project runs them, without Docker: made new for each run from
 * supabase/migrations, reached at this computer only, and removed at the end. On a Mac: `brew install postgresql@17 postgrest`.
 */

const BIN = process.env.PG_BIN ?? ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin', '/usr/lib/postgresql/17/bin'].find(existsSync) ?? '';
const POSTGREST = process.env.POSTGREST_BIN ?? 'postgrest';
const SECRET = 'only-for-tests-on-this-computer-and-nowhere-else';

export interface Local {
  url: string;
  port: number;
}
declare module 'vitest' {
  export interface ProvidedContext {
    backend: Local;
  }
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

const ENV = { ...process.env, LC_ALL: 'en_US.UTF-8' };

/** For Vitest, which hands the address to its tests. The browser tests start the same: devices/setup.ts. */
export default async function setup(project: TestProject) {
  const { local, stop } = await startLocal();
  project.provide('backend', local);
  return stop;
}

export async function startLocal(): Promise<{ local: Local; stop: () => void }> {
  if (!existsSync(join(BIN, 'initdb'))) throw new Error('PostgreSQL 17 is missing: brew install postgresql@17 postgrest, or set PG_BIN and POSTGREST_BIN');
  const folder = mkdtempSync(join(tmpdir(), 'vosli-pg-'));
  const data = join(folder, 'data');
  const port = await freePort();
  let api: ChildProcess | undefined;
  const stop = () => {
    api?.kill();
    execFileSync(join(BIN, 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], { env: ENV, stdio: 'ignore' });
    if (process.env.BACKEND_LOG) console.log(readFileSync(join(folder, 'log'), 'utf8').split('\n').filter((line) => /WARNING|ERROR|CONTEXT/.test(line)).slice(-40).join('\n'));
    rmSync(folder, { recursive: true, force: true });
  };
  execFileSync(join(BIN, 'initdb'), ['-D', data, '-U', 'supabase_admin', '-E', 'UTF8', '--locale-provider=icu', '--icu-locale=en-US', '-A', 'trust'], { env: ENV, stdio: 'ignore' });
  // What the smallest project has. Packages for Linux turn jit on, the project does not.
  const settings = ['shared_buffers=224MB', 'work_mem=2184kB', 'max_connections=60', 'jit=off', 'listen_addresses=127.0.0.1', 'unix_socket_directories=', 'fsync=off'];
  execFileSync(join(BIN, 'pg_ctl'), ['-D', data, '-l', join(folder, 'log'), '-w', '-o', `-p ${port} ${settings.map((setting) => `-c ${setting}`).join(' ')}`, 'start'], { env: ENV, stdio: 'ignore' });
  try {
    const run = (user: string, file: string) => execFileSync(join(BIN, 'psql'), [...connection(port, user), '-1', '-f', file], { env: ENV });
    run('supabase_admin', 'tests/backend/platform.sql');
    for (const file of readdirSync('supabase/migrations').sort()) run('postgres', join('supabase/migrations', file));
    const http = await freePort();
    api = spawn(POSTGREST, [], {
      env: { ...ENV, PGRST_DB_URI: `postgres://authenticator@127.0.0.1:${port}/postgres`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(http), PGRST_SERVER_HOST: '127.0.0.1', PGRST_DB_POOL: '10', PGRST_LOG_LEVEL: 'crit' },
      stdio: 'ignore',
    });
    const url = `http://127.0.0.1:${http}`;
    for (let tries = 0; ; tries++) {
      if (await fetch(url).then((answer) => answer.status < 500, () => false)) break;
      if (tries > 100) throw new Error('PostgREST does not answer');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { local: { url, port }, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

const connection = (port: number, user: string) => ['-h', '127.0.0.1', '-p', String(port), '-U', user, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', 'postgres'];

/** Asks the database itself, past every wall. */
export function admin(local: Local, sql: string, user = 'supabase_admin'): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(join(BIN, 'psql'), [...connection(local.port, user), '-f', '-'], { env: ENV, maxBuffer: 1 << 30 }, (error, stdout, stderr) => (error ? reject(new Error(stderr || error.message)) : resolve(stdout.trim())));
    child.stdin!.end(sql);
  });
}

/** A session as the sign-in service writes it. */
export function tokenOf(sub: string, claims: Record<string, unknown> = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}

export async function newAccount(local: Local, isConfirmed = true): Promise<string> {
  const id = randomUUID();
  await admin(local, `insert into auth.users values ('${id}', '${id}@example.test', ${isConfirmed ? 'now()' : 'null'})`);
  return id;
}
