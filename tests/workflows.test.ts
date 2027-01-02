import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { ask, report } from '../scripts/check-service.mjs';

const FOLDER = new URL('../.github/workflows/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, FOLDER), 'utf8').replace(/^\s*#.*\n/gmu, '');
const NAMES = readdirSync(FOLDER);
/** What stands under a key at the start of a line. */
const block = (text: string, key: string) => text.match(new RegExp(`^${key}:\\n((?: .*\\n|\\n)*)`, 'mu'))?.[1] ?? '';
/** The jobs by name. */
const jobs = (text: string) => Object.fromEntries(block(text, 'jobs').split(/^ {2}(?=[\w-]+:\n)/mu).slice(1).map((job) => [job.slice(0, job.indexOf(':')), job]));

afterEach(() => vi.unstubAllGlobals());

test('a deployment starts by hand alone, on main alone, and after all checks', () => {
  const deploy = read('deploy.yml');
  // Nothing but a person starts it.
  expect(block(deploy, 'on').trimEnd()).toBe('  workflow_dispatch:\n    inputs:\n      mode:\n        description: What to publish\n        type: choice\n        options: [production, maintenance]\n        default: production\n        required: true\n      confirm:\n        description: Only for maintenance, type "maintenance". Installed apps and synchronization go on\n        type: string\n        default: \'\'');
  const { checks, build, deploy: publish, ...others } = jobs(deploy);
  expect(others).toEqual({});
  // Maintenance has to be typed as well: without it no job runs, since each needs the one before.
  expect(checks).toContain("if: github.ref == 'refs/heads/main' && (inputs.mode != 'maintenance' || inputs.confirm == 'maintenance')\n");
  expect(checks).toContain('uses: ./.github/workflows/ci.yml\n');
  expect(build).toContain('needs: checks\n');
  expect(publish).toContain('needs: build\n');
  // Either would let a deployment go on after a failure.
  for (const name of NAMES) expect(read(name), name).not.toMatch(/continue-on-error|always\(\)|!cancelled\(\)/u);
  for (const name of NAMES.filter((name) => name !== 'deploy.yml')) expect(read(name), name).not.toMatch(/deploy-pages|upload-pages-artifact|deploy\.yml/u);
});

test('the checks leave out only what a push already ran', () => {
  const ci = read('ci.yml');
  expect(block(ci, 'on')).toBe("  push:\n    branches: ['**']\n  pull_request:\n  workflow_call:\n\n");
  const all = jobs(ci);
  expect(Object.keys(all)).toEqual(['fast', 'smoke', 'backend']);
  // A job that is left out counts as passed, so a deployment must not leave any out.
  for (const [name, job] of Object.entries(all)) expect(job.match(/^ {4}if: .*$/mu)?.[0].trim(), name).toBe("if: github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name != github.repository");
  for (const [job, step] of [['fast', 'npm run typecheck'], ['fast', 'npm test'], ['fast', 'npm run build'], ['smoke', 'npm run test:smoke'], ['backend', 'npx vitest run --config vitest.backend.config.ts'], ['backend', 'npm run test:devices -- --project=chromium']] as const) expect(all[job]).toContain(`- run: ${step}\n`);
});

test('no workflow holds a secret or may write, but the one job that publishes', () => {
  for (const name of NAMES) {
    const text = read(name);
    expect(text, name).not.toMatch(/secrets[.:[]|pull_request_target|workflow_run/u);
    expect(block(text, 'permissions').trim(), name).toBe('contents: read');
    expect(text.match(/: write$|write-all/gmu) ?? [], name).toHaveLength(name === 'deploy.yml' ? 2 : 0);
  }
});

test('every browser of the full validation runs', () => {
  const config = readFileSync(new URL('../playwright.config.ts', import.meta.url), 'utf8');
  const projects = [...config.matchAll(/\{ name: '([\w-]+)'/gu)].map((match) => match[1]);
  expect(projects.length).toBeGreaterThan(0);
  expect([...read('browsers.yml').matchAll(/project: ([\w-]+),/gu)].map((match) => match[1]).sort()).toEqual(projects.sort());
});

test.each([['ok', 'may be a while ago'], ['look', 'may be over by now'], ['', 'does not answer']])('the watcher only reads, and says how far its answer "%s" holds', async (status, words) => {
  const fetched = vi.fn(async () => Response.json(status ? { status } : { message: 'paused' }, { status: status ? 200 : 540 }));
  vi.stubGlobal('fetch', fetched);
  expect(await ask(0)).toBe(status);
  expect(fetched).toHaveBeenCalledTimes(status ? 1 : 3);
  for (const [address, init] of fetched.mock.calls as unknown as [string, RequestInit][]) {
    expect(address).toMatch(/\/rest\/v1\/rpc\/health$/u);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  }
  expect(report(status)).toContain(words);
});
