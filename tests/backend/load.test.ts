import { execFileSync } from 'node:child_process';
import { describe, expect, inject, it } from 'vitest';
import { SCHEDULER_VERSION } from '../../src/core/scheduling/fsrs';
import { studyDayOf } from '../../src/core/studyDay';
import type { Change } from '../../src/data/sync/transport';
import { makeWord, T0 } from '../support/fixtures';
import { call } from './http';
import { admin, tokenOf } from './local';

/**
 * Many accounts at once, step by step more. Runs only when asked, since it takes minutes and all of the computer:
 * `BACKEND_LOAD=1 npx vitest run --config vitest.backend.config.ts tests/backend/load.test.ts`. Never against the project.
 */
const local = inject('backend');
const PULL = '{"format":1,"after":0}';

async function accounts(count: number): Promise<string[]> {
  const ids = await admin(local, `insert into auth.users select gen_random_uuid(), 'load', now() from generate_series(1, ${count}) returning id`);
  return ids.split('\n');
}

const library = (words: number, answersEach: number): Change[] => {
  const made = Array.from({ length: words }, (_, at) => makeWord(crypto.randomUUID(), `Wort${at}`, 'das', 'bir anlam'));
  return [
    ...made.map((record): Change => ({ table: 'words', record })),
    ...made.map(({ id }): Change => ({ table: 'cards', record: { wordId: id, track: 'to_meaning', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 12.3456789, difficulty: 5.4321, state: 2, learningStep: 0, dueAt: T0 + 1, lastReviewAt: T0, lastReviewDay: studyDayOf(T0) } } })),
    ...Array.from({ length: words * answersEach }, (_, at): Change => ({ table: 'reviewLogs', record: { id: crypto.randomUUID(), mode: 'scheduled', wordId: made[at % words]!.id, track: 'to_meaning', at: T0 + at, day: studyDayOf(T0), result: 'correct', grade: 'good', schedulerVersion: SCHEDULER_VERSION } })),
  ];
};

interface Seen {
  ms: number;
  what: string;
}
const ask = async (userId: string, name: string, body: string): Promise<Seen> => {
  const from = performance.now();
  const response = await call({ url: local.url, token: tokenOf(userId) }, name, body, { signal: AbortSignal.timeout(30_000) }).catch((error: Error) => String((error.cause as { code?: string })?.code ?? error.name));
  if (typeof response === 'string') return { ms: performance.now() - from, what: response };
  const answer = (await response.json().catch(() => ({}))) as { status?: string; code?: string; reason?: string };
  return { ms: performance.now() - from, what: answer.status === 'wait' ? `wait ${answer.reason}` : (answer.status ?? answer.code ?? 'no answer') };
};

/** What the server does meanwhile: its processes, connections and who waits for whom. */
async function watched<T>(work: () => Promise<T>): Promise<{ result: T; most: Record<string, number> }> {
  const most: Record<string, number> = { cpu: 0, memoryMB: 0, active: 0, waitingForLock: 0, connections: 0 };
  let over = false;
  const watching = (async () => {
    while (!over) {
      const [pids, active, lock, connections] = (await admin(local, `select string_agg(pid::text, ','), count(*) filter (where state = 'active' and pid <> pg_backend_pid()), count(*) filter (where wait_event_type = 'Lock'), count(*) from pg_stat_activity where backend_type = 'client backend'`)).split('|');
      const lines = execFileSync('ps', ['-o', '%cpu=,rss=', '-p', pids!]).toString().trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
      const now = { cpu: lines.reduce((sum, [cpu]) => sum + cpu!, 0), memoryMB: lines.reduce((sum, [, rss]) => sum + rss!, 0) / 1024, active: Number(active), waitingForLock: Number(lock), connections: Number(connections) - 1 };
      for (const [name, value] of Object.entries(now)) most[name] = Math.round(Math.max(most[name]!, value));
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  })().catch(() => undefined);
  const result = await work();
  over = true;
  await watching;
  return { result, most };
}

const summary = (seen: Seen[], seconds?: number) => {
  const times = seen.map(({ ms }) => ms).sort((a, b) => a - b);
  const share = (part: number) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * part))] ?? 0);
  const answers: Record<string, number> = {};
  for (const { what } of seen) answers[what] = (answers[what] ?? 0) + 1;
  return { p50: share(0.5), p95: share(0.95), max: share(1), ...(seconds ? { perSecond: Math.round(seen.length / seconds) } : {}), answers };
};
const say = (name: string, value: object) => console.log(`${name}: ${JSON.stringify(value)}`);

describe.runIf(process.env.BACKEND_LOAD)('many at once', () => {
  it('small requests', { timeout: 300_000 }, async () => {
    const ids = await accounts(500);
    for (const people of [10, 100, 500]) {
      const until = performance.now() + 5000;
      const { result, most } = await watched(async () => (await Promise.all(ids.slice(0, people).map(async (id) => {
        const seen: Seen[] = [];
        while (performance.now() < until) seen.push(await ask(id, 'pull', PULL));
        return seen;
      }))).flat());
      say(`${people} people, looking for changes`, { ...summary(result, 5), ...most });
      await admin(local, 'update vosli.usage set requests = 0');
      expect(result.some(({ what }) => what === 'no answer')).toBe(false);
    }
  });

  it('first uploads of 4 MB, with small requests beside them', { timeout: 600_000 }, async () => {
    // Cut to what fits a request.
    const all = library(1000, 11);
    const body = JSON.stringify({ format: 1, seen: 0, changes: all });
    say('body', { bytes: body.length, records: all.length });
    for (const people of [1, 3, 10, 40]) {
      const [large, small] = [await accounts(people), await accounts(10)];
      let over = false;
      const { result, most } = await watched(async () => {
        const beside = Promise.all(small.map(async (id) => {
          const seen: Seen[] = [];
          while (!over) (seen.push(await ask(id, 'pull', PULL)), await new Promise((resolve) => setTimeout(resolve, 200)));
          return seen;
        }));
        const uploads = await Promise.all(large.map((id) => ask(id, 'push', body)));
        over = true;
        return { uploads, beside: (await beside).flat() };
      });
      say(`${people} uploads`, { ...summary(result.uploads), ...most });
      say('  small ones beside', summary(result.beside));
      if (people === 40) {
        const pages = await watched(() => Promise.all(large.map((id) => ask(id, 'pull', PULL))));
        say('40 pages at once', { ...summary(pages.result), ...pages.most });
      }
      await admin(local, "delete from auth.users where email = 'load'");
    }
  });

  it('one account with everything side by side', { timeout: 120_000 }, async () => {
    const [[one], others] = [await accounts(1), await accounts(10)];
    const { result, most } = await watched(async () => {
      const flood = Promise.all(Array.from({ length: 1000 }, () => ask(one!, 'pull', PULL)));
      const beside = Promise.all(others.map((id) => ask(id, 'pull', PULL)));
      return { flood: await flood, beside: await beside };
    });
    say('a flood of 1000', { ...summary(result.flood), ...most });
    say('  others beside', summary(result.beside));
  });
});
