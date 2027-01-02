import Dexie from 'dexie';
import type { BackupFile } from '../../src/data/backup';
import { openDatabase, type AppDatabase } from '../../src/data/db';
import { completeOnboarding } from '../../src/data/learningMeta';
import { connect } from '../../src/data/sync/account';
import { newSyncMemory, synchronize, type SyncMemory } from '../../src/data/sync/engine';
import { chooseCards, letGo, bringBack, listHeld } from '../../src/data/sync/held';
import type { AnyRecord } from '../../src/data/sync/records';
import type { Transport } from '../../src/data/sync/transport';
import { uniqueDbName } from './fixtures';
import { act, backupOf, differences, problemsOf, randomOf, restoreEverywhere, seedIds, unexplained, type Random } from './syncDevices';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The cloud one learner's devices share: the stand-in, or the real functions in PostgreSQL. */
export interface Cloud {
  readonly transport: Transport;
  /** What the account holds. */
  dump(): Promise<Map<string, AnyRecord>>;
  /** The time it is there, where that can be told. */
  at(now: number): void;
  /** Every refusal so far, by its code and record. */
  readonly refusals: string[];
}

interface Device {
  db: AppDatabase;
  skew: number;
  joined: boolean;
  memory: SyncMemory;
  saved: BackupFile | null;
}

export interface Stats {
  restores: number;
  lost: number;
  held: number;
  unexplained: number;
  notices: Record<string, number>;
}

/** A connection that loses requests and answers, hands a request over twice, and lets things happen in between. */
function shaky(transport: Transport, random: Random, meanwhile: () => Promise<void>, stats: Stats): Transport {
  const lossy = async <T>(call: () => Promise<T>): Promise<T> => {
    if (random() < 0.04) throw new Error('lost on the way');
    if (random() < 0.1) await meanwhile();
    const answer = await call();
    if (random() < 0.04) await call();
    if (random() < 0.05) {
      stats.lost++;
      throw new Error('answer lost');
    }
    return answer;
  };
  return { userId: transport.userId, pull: (request, signal) => lossy(() => transport.pull(request, signal)), push: (request, signal) => lossy(() => transport.push(request, signal)) };
}

export const newStats = (): Stats => ({ restores: 0, lost: 0, held: 0, unexplained: 0, notices: {} });

/** Three devices of one learner, their clocks apart, on a bad connection. Returns everything that is wrong in the end. */
export async function simulate(run: number, withRestores: boolean, stats: Stats, cloud: Cloud): Promise<string[]> {
  const restoreIds = seedIds(run * 104_729 + 7);
  try {
    return await play(run, withRestores, stats, cloud);
  } finally {
    restoreIds();
  }
}

async function play(run: number, withRestores: boolean, stats: Stats, cloud: Cloud): Promise<string[]> {
  const random = randomOf(run * 7919 + 13);
  let now = Date.UTC(2026, 5, 1);
  const names: string[] = [];
  const devices: Device[] = [];
  for (const skew of [0, Math.floor(random() * 6e5), -Math.floor(random() * 6e5)]) {
    names.push(uniqueDbName());
    const db = await openDatabase({ name: names.at(-1)! });
    await completeOnboarding(db, 'de', now);
    devices.push({ db, skew, joined: false, memory: newSyncMemory(), saved: null });
  }
  const problems: string[] = [];
  /** Every answer ever given, with the word that last had it, and every word a learner deleted or let go of. */
  const answers = new Map<string, string>();
  const removed = new Set<string>();
  const remember = async (db: AppDatabase) => {
    for (const log of await db.reviewLogs.toArray()) if (log.mode === 'scheduled') answers.set(log.id, log.wordId);
  };
  const learn = async (device: Device) => {
    // A synchronization still under way may just have made two words one, so answers are looked up again first.
    await remember(device.db);
    const before = await device.db.words.toCollection().primaryKeys();
    await act(device.db, random, now + device.skew);
    const after = new Set(await device.db.words.toCollection().primaryKeys());
    for (const id of before) if (!after.has(id)) removed.add(id);
    await remember(device.db);
  };

  const go = async (device: Device, calm: boolean) => {
    if (!device.joined) {
      await connect(device.db, cloud.transport.userId, 'join');
      device.joined = true;
    }
    const other = devices[(devices.indexOf(device) + 1) % 3]!;
    const meanwhile = async () => {
      await learn(device);
      if (other.joined && random() < 0.5) await synchronize(other.db, cloud.transport, { memory: other.memory, now: () => now });
    };
    const transport = calm ? cloud.transport : shaky(cloud.transport, random, meanwhile, stats);
    const outcome = await synchronize(device.db, transport, { memory: device.memory, now: () => now + device.skew });
    for (const { kind } of outcome.report.notices) stats.notices[kind] = (stats.notices[kind] ?? 0) + 1;
    if (outcome.status === 'stopped') problems.push(`stopped: ${outcome.reason} ${outcome.detail ?? ''}`);
    if (calm && outcome.status !== 'done') problems.push(`did not finish: ${JSON.stringify(outcome)}`);
    // The app closes now and then, and forgets what it only had in memory.
    if (random() < 0.2) device.memory = newSyncMemory();
    await remember(device.db);
    return outcome;
  };
  /** What a learner would do about what waits for them. */
  const settleHeld = async (device: Device) => {
    for (const copy of await listHeld(device.db)) {
      stats.held++;
      if (copy.why === 'deleted') {
        if (random() < 0.5) await bringBack(device.db, copy.word.id, now);
        else {
          removed.add(copy.word.id);
          await letGo(device.db, copy.word.id);
        }
      }
      else if (copy.why === 'card') await chooseCards(device.db, [copy.key.slice('held/cards/'.length)], (['device', 'account', 'sooner'] as const)[Math.floor(random() * 3)]!, now);
    }
  };

  for (let step = 0; step < 150; step++) {
    now += Math.floor(random() < 0.1 ? random() * 4 * DAY : random() * HOUR);
    cloud.at(now);
    const device = devices[Math.floor(random() * 3)]!;
    const what = random();
    if (withRestores && device.joined && what < 0.05) {
      if (!device.saved) device.saved = await backupOf(device.db, now);
      else {
        await go(device, true);
        await restoreEverywhere(device.db, device.saved, now);
        device.saved = null;
        stats.restores++;
        await go(device, true);
      }
    } else if (what < 0.12) await go(device, false);
    else if (what < 0.14) await settleHeld(device);
    else await learn(device);
  }

  for (let round = 0; round < 3; round++) {
    for (const device of devices) {
      await go(device, true);
      await settleHeld(device);
      await go(device, true);
    }
  }
  for (const [at, device] of devices.entries()) {
    const outcome = await go(device, true);
    if (outcome.waiting.length) problems.push(`${at} waits: ${JSON.stringify(outcome.waiting)}`);
    for (const line of (await differences(device.db, cloud, cloud.transport.userId)).slice(0, 3)) problems.push(`${at} differs: ${line}`);
    for (const line of (await problemsOf(device.db, now)).slice(0, 3)) problems.push(`${at} is broken: ${line}`);
    if ((await device.db.sync.count()) !== 1) problems.push(`${at} keeps notes: ${JSON.stringify((await device.db.sync.toArray()).slice(0, 4))}`);
  }
  const kept = await cloud.dump();
  if (!withRestores) for (const [id, wordId] of answers) if (!kept.has(`reviewLogs/${id}`) && !removed.has(wordId)) problems.push(`an answer is gone: ${id} of ${wordId}`);
  for (const refusal of cloud.refusals) problems.push(`refused: ${refusal}`);
  stats.unexplained += (await unexplained(devices[0]!.db)).length;
  for (const [at, name] of names.entries()) {
    devices[at]!.db.close();
    await Dexie.delete(name);
  }
  return problems.map((line) => `run ${run}: ${line}`);
}
