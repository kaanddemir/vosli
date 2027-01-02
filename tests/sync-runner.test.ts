import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncOutcome } from '../src/data/sync/engine';
import { retryDelay, startSync, type RunnerOptions, type SyncRunner } from '../src/data/sync/runner';
import type { Transport } from '../src/data/sync/transport';
import { deleteWord } from '../src/data/words';
import { add, devicesOf, freshDevice, USER } from './support/syncPair';
import { SyncServer } from './support/syncServer';

const runners: SyncRunner[] = [];
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => {
  for (const runner of runners.splice(0)) runner.stop();
  vi.useRealTimers();
});

/** Lets the database and the locks do their work. No timer moves. */
const quiet = async () => {
  for (let turn = 0; turn < 300; turn++) await new Promise((resolve) => setImmediate(resolve));
};
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await quiet();
};

function start(db: Parameters<typeof startSync>[0], transport: Transport, options: RunnerOptions = {}) {
  const outcomes: SyncOutcome['status'][] = [];
  const runner = startSync(db, transport, { random: () => 1, onOutcome: (outcome) => outcomes.push(outcome.status), ...options });
  runners.push(runner);
  return { runner, outcomes };
}

describe('waiting before another try', () => {
  it('doubles, ends at 15 minutes and is not the same for all', () => {
    expect([0, 1, 2, 30].map((failures) => retryDelay(failures, undefined, () => 1))).toEqual([2000, 4000, 8000, 900_000]);
    expect(retryDelay(0, undefined, () => 0)).toBe(1000);
  });
  it('is never shorter than the service asks for', () => {
    expect([retryDelay(9, 60_000, () => 0), retryDelay(0, 60_000, () => 1)]).toEqual([60_000, 66_000]);
  });
});

describe('the runner', () => {
  it('goes at the start and once, five seconds after the first of several changes', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const { outcomes } = start(db, server.transport(USER));
    await pass(0);
    expect(outcomes).toEqual(['done']);
    for (const term of ['Tag', 'Nacht', 'Woche']) await add(db, term, 'x');
    await pass(4900);
    expect(outcomes.length).toBe(1);
    await pass(200);
    expect(outcomes).toEqual(['done', 'done']);
    expect([...server.dump(USER).keys()].filter((key) => key.startsWith('words/')).length).toBe(3);
    // What it wrote itself is no change of the learner.
    await pass(60_000);
    expect(outcomes.length).toBe(2);
  });

  it('tries again later and later, and at once when the learner comes back', async () => {
    const { server, devices } = await devicesOf(1);
    let asked = 0;
    const down: Transport = { ...server.transport(USER), pull: () => (asked++, Promise.reject(new Error('off'))) };
    const { runner } = start(devices[0]!.db, down);
    await pass(0);
    await pass(1999);
    expect(asked).toBe(1);
    await pass(1);
    expect(asked).toBe(2);
    await add(devices[0]!.db, 'Tag', 'gün');
    await pass(3900);
    expect(asked).toBe(2);
    runner.wake();
    await pass(0);
    expect(asked).toBe(3);
  });

  it('keeps the wait the service asked for, whatever happens here', async () => {
    const { server, devices } = await devicesOf(1);
    let asked = 0;
    const busy: Transport = { ...server.transport(USER), pull: async () => (asked++, { status: 'wait', reason: 'usage', after: 60_000 }) };
    const { runner } = start(devices[0]!.db, busy, { random: () => 0 });
    await pass(0);
    await add(devices[0]!.db, 'Tag', 'gün');
    runner.wake();
    await pass(59_000);
    expect(asked).toBe(1);
    await pass(1000);
    expect(asked).toBe(2);
  });

  it('asks nothing without an account, and nothing after it was stopped', async () => {
    const server = new SyncServer();
    const device = await freshDevice(server);
    const { outcomes } = start(device.db, server.transport(USER));
    await pass(0);
    await add(device.db, 'Tag', 'gün');
    await pass(60_000);
    expect([outcomes, server.requests]).toEqual([['off'], 0]);
  });

  it('sends a deletion soon although the account is full, and does not ask in between', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const old = await add(db, 'Tag', 'g'.repeat(1500));
    await devices[0]!.sync();
    server.storage = 2500;
    await add(db, 'Woche', 'w'.repeat(1500));
    const { outcomes } = start(db, server.transport(USER));
    await pass(0);
    expect(outcomes).toEqual(['later']);
    await pass(10 * 60_000);
    expect(outcomes).toEqual(['later']);
    await deleteWord(db, old.id);
    await pass(5200);
    expect(outcomes.at(-1)).toBe('done');
    expect([...server.dump(USER).keys()].filter((key) => key.startsWith('words/')).length).toBe(1);
  });

  it('works in one tab at a time and tells the other', async () => {
    const { server, devices } = await devicesOf(2);
    await add(devices[1]!.db, 'Tag', 'gün');
    await devices[1]!.sync();
    let open = 0;
    let most = 0;
    const real = server.transport(USER);
    const counted: Transport = {
      ...real,
      pull: async (request, signal) => {
        most = Math.max(most, ++open);
        for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
        open--;
        return real.pull(request, signal);
      },
    };
    let told = 0;
    const tabs = [start(devices[0]!.db, counted, { onChangedElsewhere: () => told++ }), start(devices[0]!.db, counted, { onChangedElsewhere: () => told++ })];
    await pass(0);
    await pass(5000);
    expect([most, told]).toEqual([1, 1]);
    expect(tabs.every(({ outcomes }) => outcomes.includes('done'))).toBe(true);
  });

  it('says when the device itself fails, and tries again', async () => {
    const { server, devices } = await devicesOf(2);
    await add(devices[1]!.db, 'Tag', 'gün');
    await devices[1]!.sync();
    const { db } = devices[0]!;
    const full = () => {
      throw new Error('full');
    };
    db.words.hook('creating', full);
    const errors: unknown[] = [];
    const { outcomes } = start(db, server.transport(USER), { onError: (error) => errors.push(error) });
    await pass(0);
    expect([errors.length, outcomes, await db.words.count()]).toEqual([1, [], 0]);
    db.words.hook('creating').unsubscribe(full);
    await pass(2000);
    expect([outcomes, await db.words.count()]).toEqual([['done'], 1]);
  });
});
