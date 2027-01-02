import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { newStats, simulate, type Cloud } from '../support/syncSimulation';
import { dumpOf, localTransport } from './http';
import { admin, newAccount } from './local';

const local = inject('backend');
const [FROM, RUNS] = [Number(process.env.SYNC_FROM ?? 0), Number(process.env.SYNC_RUNS ?? 6)];

// Small pages and no wait, as with the stand-in. Every other test meets the limits as they are.
const small = (made: string) => made.replace('2000, 4000000, 1000000, 12000000, 2000, 4000000', '2000, 4000000, 1000000, 12000000, 7, 4000000');
let before = '';
beforeAll(async () => {
  before = await admin(local, "select pg_get_functiondef('vosli.limits()'::regprocedure)");
  expect(small(before)).not.toBe(before);
  await admin(local, small(before), 'postgres');
  await admin(local, `update vosli.project set settings = '{"requests": 1000000, "received": 2000000000, "tight_sent": 300000000, "tight_received": 2000000000}' where is_only`, 'postgres');
});
afterAll(async () => {
  await admin(local, before, 'postgres');
  await admin(local, "update vosli.project set settings = '{}' where is_only", 'postgres');
});

async function real(): Promise<Cloud> {
  const userId = await newAccount(local);
  const transport = localTransport(local, userId);
  return { transport, dump: () => dumpOf(local, userId), at: () => {}, refusals: transport.refusals };
}

describe('three devices of one learner on the real functions', () => {
  for (const withRestores of [false, true]) {
    it(`agree in the end${withRestores ? ', also when old backups are restored on all of them' : ''}`, { timeout: 600_000 }, async () => {
      const stats = newStats();
      const problems: string[] = [];
      for (let run = FROM; run < FROM + RUNS; run++) problems.push(...(await simulate(run, withRestores, stats, await real())));
      if (process.env.SYNC_STATS) console.log(JSON.stringify(stats));
      expect(problems.slice(0, 12)).toEqual([]);
      // What is kept of each library's size is still what reading it gives.
      expect(await admin(local, 'select count(*) from vosli.libraries l join vosli.measure_accounts() m using (user_id) where l.bytes <> m.bytes')).toBe('0');
      expect(stats.lost).toBeGreaterThan(0);
    });
  }
});
