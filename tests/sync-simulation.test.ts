import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { SyncServer } from './support/syncServer';
import { newStats, simulate, type Cloud } from './support/syncSimulation';

const USER = 'learner';
const [FROM, RUNS] = [Number(process.env.SYNC_FROM ?? 0), Number(process.env.SYNC_RUNS ?? 12)];

function standIn(): Cloud {
  const server = new SyncServer();
  server.account(USER);
  server.pageRecords = 7;
  server.limits.requests = Infinity;
  return {
    transport: server.transport(USER),
    dump: async () => server.dump(USER),
    at: (now) => void (server.now = now),
    get refusals() {
      return server.refusals.map((refusal) => refusal.message);
    },
  };
}

describe('three devices of one learner', () => {
  for (const withRestores of [false, true]) {
    it(`agree in the end${withRestores ? ', also when old backups are restored on all of them' : ''}`, { timeout: 120_000 }, async () => {
      const stats = newStats();
      const problems: string[] = [];
      for (let run = FROM; run < FROM + RUNS; run++) problems.push(...(await simulate(run, withRestores, stats, standIn())));
      if (process.env.SYNC_STATS) console.log(JSON.stringify(stats));
      expect(problems.slice(0, 12)).toEqual([]);
      expect(stats.lost).toBeGreaterThan(0);
      if (withRestores) expect(stats.restores).toBeGreaterThan(0);
    });
  }
});
