import { openDatabase, type AppDatabase } from '../../src/data/db';
import { completeOnboarding } from '../../src/data/learningMeta';
import { connect } from '../../src/data/sync/account';
import { newSyncMemory, synchronize, type SyncMemory, type SyncOutcome } from '../../src/data/sync/engine';
import type { Transport } from '../../src/data/sync/transport';
import type { LearningLanguage, Word } from '../../src/data/types';
import { addWord } from '../../src/data/words';
import { T0, uniqueDbName } from './fixtures';
import { differences, problemsOf } from './syncDevices';
import { SyncServer } from './syncServer';

export const USER = 'learner';

export interface SyncDevice {
  db: AppDatabase;
  memory: SyncMemory;
  sync(transport?: Transport): Promise<SyncOutcome>;
}

/** Devices of one account, each in step with it from the start. */
export async function devicesOf(count: number, server = new SyncServer(), userId = USER): Promise<{ server: SyncServer; devices: SyncDevice[] }> {
  server.account(userId);
  server.now = T0 + 86_400_000;
  const devices = await Promise.all(Array.from({ length: count }, () => freshDevice(server, userId)));
  for (const device of devices) {
    await connect(device.db, userId, 'join');
    await device.sync();
  }
  return { server, devices };
}

export async function freshDevice(server: SyncServer, userId = USER): Promise<SyncDevice> {
  const db = await openDatabase({ name: uniqueDbName() });
  await completeOnboarding(db, 'de', T0);
  const memory = newSyncMemory();
  return { db, memory, sync: (transport = server.transport(userId)) => synchronize(db, transport, { memory, now: () => server.now }) };
}

/** Everybody hears of everything. */
export async function settleAll(devices: readonly SyncDevice[]): Promise<void> {
  for (let round = 0; round < 3; round++) for (const device of devices) await device.sync();
}

export async function expectAgreement(server: SyncServer, devices: readonly SyncDevice[], userId = USER): Promise<string[]> {
  const problems: string[] = [];
  for (const [at, { db }] of devices.entries()) {
    problems.push(...(await differences(db, server, userId)).map((line) => `${at}: ${line}`), ...(await problemsOf(db, server.now)).map((line) => `${at}: ${line}`));
    const left = (await db.sync.toArray()).filter((row) => row.key !== 'state' && !row.key.startsWith('held/'));
    if (left.length) problems.push(`${at} still notes ${JSON.stringify(left[0])}`);
  }
  return problems;
}

export async function add(db: AppDatabase, term: string, meaning: string, { at = T0, language = 'de' as LearningLanguage, article = null as string | null, choice = null as string | null } = {}): Promise<Word> {
  const added = await addWord(db, { term, article, plural: null, meanings: [meaning] }, choice, [], at, language);
  if (added.kind !== 'saved') throw new Error(`${term} is a conflict`);
  return added.word;
}
