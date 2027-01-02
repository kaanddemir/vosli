import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { blankDraft } from '../src/core/importReview';
import { LEARNING_LANGUAGES } from '../src/core/languages/capabilities';
import { SCHEDULER_VERSION } from '../src/core/scheduling/fsrs';
import { studyDayOf } from '../src/core/studyDay';
import { same } from '../src/core/sync/same';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { repairFutureRecords } from '../src/data/clockRepair';
import { addWordsToCollection, createCustomCollection } from '../src/data/collections';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { commitImport } from '../src/data/importCommit';
import { completeOnboarding, readLearningLanguage, readOnboarding } from '../src/data/learningMeta';
import { resetAllData } from '../src/data/reset';
import { addStarterCollection } from '../src/data/starter';
import { connect, disconnect, OtherAccountError, readState, readSynced, readUnsent, setPaused } from '../src/data/sync/account';
import { listHeld } from '../src/data/sync/held';
import { isNote, type AnyRecord } from '../src/data/sync/records';
import type { Change, Transport } from '../src/data/sync/transport';
import type { ScheduledLog, Word } from '../src/data/types';
import { deleteWord, setFavorite, updateWord } from '../src/data/words';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { uuid } from './support/ids';
import { act, backupOf, randomOf, restoreEverywhere, reviewOf, unexplained } from './support/syncDevices';
import { add, devicesOf, expectAgreement, freshDevice, settleAll, USER } from './support/syncPair';
import { SyncServer } from './support/syncServer';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const draftOf = ({ term, article, plural, meanings }: Word) => ({ term, article, plural, meanings });
const answer = (wordId: string, at: number): ScheduledLog => ({ id: crypto.randomUUID(), mode: 'scheduled', wordId, track: 'to_meaning', at, day: studyDayOf(at), result: 'correct', grade: 'good', schedulerVersion: SCHEDULER_VERSION });

/** What is noted must lead back exactly to what was last agreed on. */
async function missingNotes(db: AppDatabase, agreed: ReadonlyMap<string, AnyRecord>): Promise<string[]> {
  const now = await readSynced(db);
  const notes = new Map((await db.sync.toArray()).filter(isNote).map((note) => [note.key, note.base]));
  return [...new Set([...agreed.keys(), ...now.keys(), ...notes.keys()])].filter((key) => (notes.has(key) ? !same(notes.get(key) ?? undefined, agreed.get(key)) : !same(now.get(key), agreed.get(key))));
}

describe('without an account', () => {
  it('nothing is ever noted, whatever the learner does', async () => {
    const db = await openDatabase({ name: uniqueDbName() });
    await completeOnboarding(db, 'de', T0);
    const random = randomOf(5);
    for (let step = 0; step < 150; step++) await act(db, random, T0 + step * HOUR);
    await addStarterCollection(db, 'de', 'Essentials', 'en', T0);
    const saved = await backupOf(db, T0);
    await restoreBackup(db, saved, T0);
    await repairFutureRecords(db, T0 + HOUR);
    expect(await db.sync.count()).toBe(0);
  });

  it('no request is made', async () => {
    const server = new SyncServer();
    const device = await freshDevice(server);
    await add(device.db, 'Tag', 'gün');
    expect(await device.sync()).toMatchObject({ status: 'off', changed: false });
    expect([server.requests, await device.db.sync.count()]).toEqual([0, 0]);
  });
});

describe('noting changes', () => {
  it('misses none, whoever writes', { timeout: 30_000 }, async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const random = randomOf(11);
    for (let step = 0; step < 60; step++) await act(db, random, T0 + step * HOUR);
    server.now = T0 + 60 * HOUR;
    expect(await devices[0]!.sync()).toMatchObject({ status: 'done', waiting: [] });
    const agreed = await readSynced(db);
    expect((await db.sync.toArray()).length).toBe(1);
    for (let step = 60; step < 260; step++) await act(db, random, T0 + step * HOUR);
    expect(await missingNotes(db, agreed)).toEqual([]);
    await addStarterCollection(db, 'en', 'Essentials', 'tr', T0);
    expect(await repairFutureRecords(db, T0 + 100 * HOUR)).toBe(true);
    expect(await missingNotes(db, agreed)).toEqual([]);
  });

  it('stands or falls with the change', async () => {
    const { devices } = await devicesOf(1);
    const { db } = devices[0]!;
    await expect(
      db.transaction('rw', db.words, async () => {
        await db.words.add(makeWord(uuid('a'), 'Tag', null, 'gün'));
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect([await db.words.count(), (await db.sync.toArray()).map((row) => row.key)]).toEqual([0, ['state']]);
  });

  it('keeps one row for each record, with what both last agreed on', async () => {
    const { devices } = await devicesOf(1);
    const { db, sync } = devices[0]!;
    const saved = await add(db, 'Tag', 'gün');
    await sync();
    await setFavorite(db, saved.id, true, T0 + 1);
    await updateWord(db, saved.id, { ...draftOf(saved), plural: 'Tage' }, T0 + 2);
    expect((await db.sync.toArray()).filter(isNote)).toEqual([{ key: `words/${saved.id}`, base: saved }]);
  });
});

describe('requests', () => {
  it('are few for a large library, and a new device gets all of it', { timeout: 60_000 }, async () => {
    const server = new SyncServer();
    server.account(USER);
    server.now = T0 + DAY;
    const device = await freshDevice(server);
    const ids = Array.from({ length: 3000 }, () => crypto.randomUUID());
    await device.db.words.bulkAdd(ids.map((id, at) => makeWord(id, `wort${at}`, null, 'x')));
    await device.db.reviewLogs.bulkAdd(ids.flatMap((id) => [answer(id, T0), { id: crypto.randomUUID(), mode: 'practice' as const, wordId: id, track: 'to_word' as const, at: T0, result: 'correct' as const }]));
    await connect(device.db, USER, 'join');
    expect((await device.sync()).status).toBe('done');
    expect(server.requests).toBeLessThan(12);
    const other = await freshDevice(server);
    await connect(other.db, USER, 'join');
    await other.sync();
    expect(await other.db.words.count()).toBe(3000);
    expect(await expectAgreement(server, [device, other])).toEqual([]);
  });

  it('are refused whole when they would leave a link broken, and never answered as a success first', async () => {
    const { server, devices } = await devicesOf(1);
    const word = await add(devices[0]!.db, 'Tag', 'gün');
    await devices[0]!.sync();
    const before = server.dump(USER);
    const { rev } = server.accounts.get(USER)!;
    const member = { collectionId: uuid('list'), wordId: word.id, addedAt: T0 };
    expect(server.push(USER, { format: 1, seen: rev, changes: [{ table: 'words', record: { ...word, plural: 'Tage' } }, { table: 'collectionMembers', record: member }] })).toMatchObject({ status: 'refused' });
    expect([server.dump(USER), server.accounts.get(USER)!.rev]).toEqual([before, rev]);
  });

  it('come to the same when repeated, late or out of order', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const seen: { seen: number; changes: Change[]; format: number }[] = [];
    const real = server.transport(USER);
    const listening: Transport = { ...real, push: (request, signal) => (seen.push(structuredClone(request)), real.push(request, signal)) };
    const saved = await add(db, 'Tag', 'gün');
    await devices[0]!.sync(listening);
    await updateWord(db, saved.id, { ...draftOf(saved), plural: 'Tage' }, T0 + 1);
    await devices[0]!.sync(listening);
    const before = server.dump(USER);
    for (const request of [...seen].reverse()) expect(server.push(USER, request)).toMatchObject({ status: 'stale' });
    expect(server.dump(USER)).toEqual(before);
  });

  it('that were answered into nowhere are not sent as something new', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const real = server.transport(USER);
    const deaf: Transport = {
      ...real,
      push: async (request, signal) => {
        await real.push(request, signal);
        throw new Error('gone');
      },
    };
    const saved = await add(db, 'Tag', 'gün');
    await updateWord(db, saved.id, { ...draftOf(saved), meanings: ['gün', 'gündüz'] }, T0 + 1);
    expect(await devices[0]!.sync(deaf)).toMatchObject({ status: 'later', reason: 'offline' });
    // A meaning taken out meanwhile does not come back with what was sent before.
    await updateWord(db, saved.id, draftOf(saved), T0 + 2);
    const gone = await add(db, 'Nacht', 'gece');
    await devices[0]!.sync(deaf);
    await deleteWord(db, gone.id);
    expect((await devices[0]!.sync()).status).toBe('done');
    expect((await db.words.toArray()).map((word) => word.meanings)).toEqual([['gün']]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('leave a change made meanwhile unsent', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const saved = await add(db, 'Tag', 'gün');
    const real = server.transport(USER);
    let edits = 0;
    const slow: Transport = {
      ...real,
      push: async (request, signal) => {
        const result = await real.push(request, signal);
        if (edits++ === 0) await updateWord(db, saved.id, { ...draftOf(saved), plural: 'Tage' }, T0 + 1);
        return result;
      },
    };
    expect((await devices[0]!.sync(slow)).status).toBe('done');
    expect(edits).toBe(2);
    expect((server.dump(USER).get(`words/${saved.id}`) as Word).plural).toBe('Tage');
  });

  it('that take too long count as failed', async () => {
    const { server, devices } = await devicesOf(1);
    const { synchronize } = await import('../src/data/sync/engine');
    let aborted = false;
    const silent: Transport = { ...server.transport(USER), pull: (_, signal) => new Promise(() => signal.addEventListener('abort', () => (aborted = true))) };
    expect(await synchronize(devices[0]!.db, silent, { timeoutMs: 5 })).toMatchObject({ status: 'later', reason: 'offline' });
    expect(aborted).toBe(true);
  });

  it('change nothing when a pull stops halfway', async () => {
    const { server, devices } = await devicesOf(2);
    for (let at = 0; at < 10; at++) await add(devices[0]!.db, `wort${at}`, 'x');
    await devices[0]!.sync();
    server.pageRecords = 3;
    const real = server.transport(USER);
    let pages = 0;
    const broken: Transport = { ...real, pull: (request, signal) => (++pages > 2 ? Promise.reject(new Error('off')) : real.pull(request, signal)) };
    const before = await readState(devices[1]!.db);
    expect((await devices[1]!.sync(broken)).status).toBe('later');
    expect([await devices[1]!.db.words.count(), await readState(devices[1]!.db)]).toEqual([0, before]);
    await devices[1]!.sync();
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});

describe('limits', () => {
  it('make synchronization wait and cost nothing', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    server.limits.requests = 0;
    await add(db, 'Tag', 'gün');
    const notes = await db.sync.toArray();
    const outcome = await devices[0]!.sync();
    expect(outcome).toMatchObject({ status: 'later', reason: 'usage' });
    expect(outcome.status === 'later' && outcome.after! > 0 && outcome.after! <= 5 * 60_000).toBe(true);
    expect(await db.sync.toArray()).toEqual(notes);
    // The device's own backup asks nobody.
    const asked = server.requests;
    expect(parseBackup(await exportBackupText(db, T0)).ok).toBe(true);
    expect(server.requests).toBe(asked);
    server.now += 5 * 60_000;
    server.limits.requests = 300;
    expect((await devices[0]!.sync()).status).toBe('done');
  });

  it('let deletions through where there is no room, and send the rest once there is', async () => {
    const { server, devices } = await devicesOf(2);
    const [{ db }] = devices as [(typeof devices)[0], ...typeof devices];
    const [gone, kept] = [await add(db, 'Tag', 'gün'), await add(db, 'Nacht', 'gece')];
    const list = await createCustomCollection(db, 'Liste', T0, 'de');
    await addWordsToCollection(db, list.id, [kept.id], T0);
    await settleAll(devices);
    server.isFull = true;
    // One that goes before all else, one that would share a request with what is new.
    await deleteWord(db, gone.id);
    await db.collectionMembers.where({ collectionId: list.id }).delete();
    await add(db, 'Haus', 'ev');
    expect(await devices[0]!.sync()).toMatchObject({ status: 'later', reason: 'busy', after: 3_600_000 });
    const held = () => [...server.dump(USER).keys()].filter((key) => !key.startsWith('meta/'));
    expect(held().sort()).toEqual([`collections/${list.id}`, `words/${kept.id}`].sort());
    expect((await readUnsent(db)).changes).toBe(1);
    expect(await db.words.count()).toBe(2);
    const asked = server.requests;
    expect((await devices[0]!.sync()).status).toBe('later');
    expect(server.requests - asked).toBe(2);
    server.isFull = false;
    await settleAll(devices);
    expect(await expectAgreement(server, devices)).toEqual([]);
    expect(held()).toHaveLength(3);
  });

  it('keep what a full account has no room for, make room by themselves and go on once there is some', async () => {
    const { server, devices } = await devicesOf(2);
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    const old = await add(a.db, 'Tag', 'g'.repeat(1500));
    const kept = await add(a.db, 'Nacht', 'n'.repeat(1500));
    await settleAll(devices);
    server.storage = 3500;
    await add(a.db, 'Woche', 'w'.repeat(1500));
    const full = { status: 'later', reason: 'storage', after: HOUR };
    expect(await a.sync()).toMatchObject(full);
    expect((await readUnsent(a.db)).changes).toBe(1);
    // Asked again, it only fetches: the same answer is not worth sending everything for.
    const pushes: Change[][] = [];
    const real = server.transport(USER);
    const watched: Transport = { ...real, push: (request, signal) => (pushes.push([...request.changes]), real.push(request, signal)) };
    expect(await a.sync(watched)).toMatchObject({ status: 'later', reason: 'storage' });
    expect(pushes).toEqual([]);
    // Studying and backups never notice.
    expect(parseBackup(await exportBackupText(a.db, server.now))).toMatchObject({ ok: true, counts: { words: 3 } });
    // A change that takes less goes although the new word cannot.
    await updateWord(a.db, kept.id, { ...draftOf(kept), meanings: ['gece'] }, T0 + HOUR);
    server.storage = 2500;
    expect(await a.sync()).toMatchObject({ status: 'later', reason: 'storage' });
    expect((await readUnsent(a.db)).changes).toBe(1);
    // A deletion is enough. Nothing else has to be done.
    server.storage = 3000;
    await deleteWord(a.db, old.id);
    expect(await a.sync()).toMatchObject({ status: 'done' });
    await settleAll(devices);
    expect(await expectAgreement(server, devices)).toEqual([]);
    expect(await b.db.words.count()).toBe(2);
  });

  it('go on after another device made room, and after the hour is over', async () => {
    const { server, devices } = await devicesOf(2);
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    const old = await add(b.db, 'Tag', 'g'.repeat(1500));
    await settleAll(devices);
    server.storage = 2000;
    await add(a.db, 'Woche', 'w'.repeat(1000));
    expect(await a.sync()).toMatchObject({ status: 'later', reason: 'storage' });
    await deleteWord(b.db, old.id);
    expect(await b.sync()).toMatchObject({ status: 'done' });
    expect(await a.sync()).toMatchObject({ status: 'done' });
    await add(a.db, 'Monat', 'm'.repeat(1500));
    expect(await a.sync()).toMatchObject({ status: 'later', reason: 'storage' });
    server.storage = Infinity;
    server.now += HOUR + 1;
    expect(await a.sync()).toMatchObject({ status: 'done' });
    await settleAll(devices);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('count a request that was refused', () => {
    const server = new SyncServer();
    server.account(USER);
    server.limits.requests = 2;
    const bad = { format: 1, seen: 0, changes: [{ table: 'words', record: { nonsense: true } }] as unknown as Change[] };
    expect([server.push(USER, bad).status, server.push(USER, bad).status, server.push(USER, bad).status]).toEqual(['refused', 'refused', 'wait']);
  });

  it('let one record wait alone, unchanged, until its date is repaired', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    for (let at = 0; at < 20; at++) await add(db, `wort${at}`, 'x');
    const ahead = await add(db, 'Morgen', 'yarın', { at: server.now + 400 * DAY });
    await reviewOf(db, ahead, 'to_meaning', server.now + 400 * DAY);
    const outcome = await devices[0]!.sync();
    expect(outcome).toMatchObject({ status: 'done', waiting: [{ table: 'words', key: ahead.id, reason: 'future', name: 'Morgen' }] });
    expect(server.dump(USER).size).toBe(22);
    // Not asked again as it is.
    const refusals = server.refusals.length;
    await devices[0]!.sync();
    expect(server.refusals.length).toBe(refusals);
    await repairFutureRecords(db, server.now);
    expect(await devices[0]!.sync()).toMatchObject({ status: 'done', waiting: [] });
    expect(await unexplained(db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('do not take a card that is due in years for a wrong clock', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    const word = await add(db, 'Tag', 'gün');
    await db.cards.add({ wordId: word.id, track: 'to_word', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 36_500, difficulty: 5, state: 2, learningStep: 0, dueAt: T0 + 36_500 * DAY, lastReviewAt: T0, lastReviewDay: studyDayOf(T0) } });
    expect(await devices[0]!.sync()).toMatchObject({ status: 'done', waiting: [] });
    expect(server.dump(USER).has(`cards/${word.id}/to_word`)).toBe(true);
  });

  it('send a history larger than a request in parts that appear together', { timeout: 30_000 }, async () => {
    const { server, devices } = await devicesOf(2);
    const { db } = devices[0]!;
    const word = await add(db, 'oft', 'sık');
    const logs = Array.from({ length: 18_000 }, (_, at) => answer(word.id, T0 + at));
    await db.reviewLogs.bulkAdd(logs);
    const pushes: number[] = [];
    const real = server.transport(USER);
    const outcome = await devices[0]!.sync({
      ...real,
      push: async (request, signal) => {
        const result = await real.push(request, signal);
        if (request.transfer) pushes.push(server.dump(USER).size);
        return result;
      },
    });
    expect(outcome.status).toBe('done');
    expect(pushes.length).toBeGreaterThan(3);
    // Nobody sees a part of it.
    expect(new Set(pushes.slice(0, -1))).toEqual(new Set([2]));
    expect(await devices[1]!.sync()).toMatchObject({ status: 'done' });
    expect(await devices[1]!.db.reviewLogs.count()).toBe(18_000);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('leave a setting that is too large on the device and name it', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    await db.meta.put({ key: 'dictionaryDismissals', value: Array.from({ length: 11_000 }, (_, at) => `dict:de:${'x'.repeat(90)}${at}`) });
    const word = await add(db, 'Tag', 'gün');
    expect(await devices[0]!.sync()).toMatchObject({ status: 'done', waiting: [{ table: 'meta', key: 'dictionaryDismissals', reason: 'too_large' }] });
    expect([server.dump(USER).has(`words/${word.id}`), ((await db.meta.get('dictionaryDismissals'))!.value as string[]).length]).toEqual([true, 11_000]);
  });
});

describe('what the service sends', () => {
  it('stops everything unchanged when the app does not know it', async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    await add(db, 'Tag', 'gün');
    const real = server.transport(USER);
    const before = await db.sync.toArray();
    const strange = (record: object): Transport => ({ ...real, pull: async () => ({ status: 'ok', rows: [{ table: 'words', record, rev: 99 }] as never, rev: 99, more: false, now: 0 }) });
    for (const record of [{ ...makeWord(uuid('a'), 'x', null, 'y'), colour: 'red' }, { ...makeWord(uuid('a'), 'x', null, 'y'), identityKey: 'z|' }, { id: 'a' }]) expect(await devices[0]!.sync(strange(record))).toMatchObject({ status: 'stopped', reason: 'unreadable' });
    expect(await devices[0]!.sync({ ...real, pull: async () => ({ status: 'format' }) })).toMatchObject({ status: 'stopped', reason: 'update_needed' });
    expect([await db.words.count(), await db.sync.toArray()]).toEqual([1, before]);
  });

  it('is read once more from the beginning when a link is broken', async () => {
    const { server, devices } = await devicesOf(2);
    const word = await add(devices[0]!.db, 'Tag', 'gün');
    await reviewOf(devices[0]!.db, word, 'to_meaning', T0 + 1);
    await devices[0]!.sync();
    const real = server.transport(USER);
    let first = true;
    const holed: Transport = {
      ...real,
      pull: async (request, signal) => {
        const page = await real.pull(request, signal);
        if (page.status !== 'ok' || !first) return page;
        first = false;
        return { ...page, rows: page.rows.filter((row) => row.table !== 'words') };
      },
    };
    expect((await devices[1]!.sync(holed)).status).toBe('done');
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('keeps null and absent apart on the way there and back', async () => {
    const { devices } = await devicesOf(2);
    const word = await add(devices[0]!.db, 'Tag', 'gün');
    await reviewOf(devices[0]!.db, word, 'to_meaning', T0 + 1);
    await setFavorite(devices[0]!.db, word.id, true, T0);
    await settleAll(devices);
    await setFavorite(devices[0]!.db, word.id, false, T0 + 1);
    await settleAll(devices);
    const there = devices[1]!.db;
    expect(Object.entries((await there.words.get(word.id))!).filter(([, value]) => value === null).map(([key]) => key).sort()).toEqual(['article', 'favoritedAt', 'plural', 'senseTag']);
    expect(Object.keys((await there.reviewLogs.toArray())[0]!)).toEqual(expect.not.arrayContaining(['hinted', 'retry']));
  });

  it('is new to every backup of this device', async () => {
    const { devices } = await devicesOf(2);
    await add(devices[0]!.db, 'Tag', 'gün');
    await devices[1]!.db.meta.put({ key: 'lastBackupAt', value: T0 });
    await settleAll(devices);
    expect((await devices[1]!.db.meta.get('unsavedSince'))!.value).toBeGreaterThan(T0);
  });
});

describe('a repaired clock', () => {
  it.each([0, 1])('reaches the other devices and is never undone, heard from device %i first', async (first) => {
    const { server, devices } = await devicesOf(2);
    const word = await add(devices[0]!.db, 'Tag', 'gün');
    // Fast by hours: too little to be refused, and put right later.
    await reviewOf(devices[0]!.db, word, 'to_meaning', server.now + 5 * HOUR);
    await settleAll(devices);
    const { db } = devices[0]!;
    const [log] = await db.reviewLogs.toArray();
    const right = { ...(log as ScheduledLog), at: server.now, day: studyDayOf(server.now) };
    const { replay } = await import('../src/core/scheduling/replay');
    await db.transaction('rw', db.reviewLogs, db.cards, async () => {
      await db.reviewLogs.put(right);
    });
    const card = (await db.cards.toArray())[0]!;
    await db.cards.put({ ...card, fsrs: (await replay([right]))! });
    await setFavorite(devices[1]!.db, word.id, true, T0);
    await devices[first]!.sync();
    await settleAll(devices);
    expect(await devices[1]!.db.reviewLogs.toArray()).toEqual([right]);
    expect(await unexplained(devices[1]!.db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});

describe('accounts', () => {
  const signedIn = async () => {
    const { server, devices } = await devicesOf(1);
    const { db } = devices[0]!;
    await add(db, 'Tag', 'gün');
    await devices[0]!.sync();
    return { server, device: devices[0]!, db };
  };

  it('never mix: another one is asked nothing until the learner decides', async () => {
    const { server, device, db } = await signedIn();
    server.account('other');
    const asked = server.requests;
    expect(await device.sync(server.transport('other'))).toMatchObject({ status: 'stopped', reason: 'other_account' });
    await expect(connect(db, 'other', 'join')).rejects.toBeInstanceOf(OtherAccountError);
    expect([server.requests, server.dump('other').size]).toEqual([asked, 0]);

    await disconnect(db, 'keep');
    await connect(db, 'other', 'join');
    expect((await device.sync(server.transport('other'))).status).toBe('done');
    expect(server.dump('other').size).toBe(server.dump(USER).size);
    expect(await expectAgreement(server, [device], 'other')).toEqual([]);
  });

  it('take the place of what is here only once all of it has arrived', async () => {
    const { server } = await signedIn();
    const device = await freshDevice(server);
    const own = await add(device.db, 'Nacht', 'gece');
    await connect(device.db, USER, 'replace');
    server.pageRecords = 1;
    const real = server.transport(USER);
    let pages = 0;
    await device.sync({ ...real, pull: (request, signal) => (++pages > 1 ? Promise.reject(new Error('off')) : real.pull(request, signal)) });
    expect((await device.db.words.toArray()).map((word) => word.id)).toEqual([own.id]);
    await device.sync();
    expect((await device.db.words.toArray()).map((word) => word.term)).toEqual(['Tag']);
    expect(await expectAgreement(server, [device])).toEqual([]);
  });

  it('are left with or without the words, and neither is a deletion', async () => {
    const { server, db } = await signedIn();
    const there = server.dump(USER);
    await add(db, 'Nacht', 'gece');
    expect((await readUnsent(db)).changes).toBe(1);
    await disconnect(db, 'keep');
    expect([await db.words.count(), await db.sync.count()]).toEqual([2, 0]);
    await connect(db, USER, 'join');
    await disconnect(db, 'remove');
    expect([await db.words.count(), await db.sync.count(), await readLearningLanguage(db)]).toEqual([0, 0, 'de']);
    expect(server.dump(USER)).toEqual(there);
  });

  it('can be paused, and changes are noted meanwhile', async () => {
    const { server, device, db } = await signedIn();
    await setPaused(db, true);
    const asked = server.requests;
    await add(db, 'Nacht', 'gece');
    expect((await device.sync()).status).toBe('off');
    expect(server.requests).toBe(asked);
    await setPaused(db, false);
    await device.sync();
    expect(await expectAgreement(server, [device])).toEqual([]);
  });

  it('that are left while a request is out get nothing of it, and it is no error', async () => {
    const { server, db } = await signedIn();
    const other = await freshDevice(server);
    await connect(other.db, USER, 'join');
    const real = server.transport(USER);
    const leaving = (after: 'pull' | 'push'): Transport => ({
      ...real,
      pull: async (request, signal) => {
        const page = await real.pull(request, signal);
        if (after === 'pull') await disconnect(other.db, 'keep');
        return page;
      },
      push: async (request, signal) => {
        const answer = await real.push(request, signal);
        await disconnect(other.db, 'keep');
        return answer;
      },
    });
    expect(await other.sync(leaving('pull'))).toMatchObject({ status: 'off' });
    expect([await other.db.words.count(), await other.db.sync.count()]).toEqual([0, 0]);
    await connect(other.db, USER, 'join');
    await add(other.db, 'Nacht', 'gece');
    expect(await other.sync(leaving('push'))).toMatchObject({ status: 'off' });
    expect([await other.db.sync.count(), await db.words.count()]).toEqual([0, 1]);
  });

  it('that were deleted elsewhere leave the words here', async () => {
    const { server, device, db } = await signedIn();
    server.accounts.delete(USER);
    expect(await device.sync()).toMatchObject({ status: 'stopped', reason: 'account_gone' });
    expect([await db.words.count(), await db.sync.count()]).toEqual([1, 0]);
  });

  it('keep what waits for the learner after signing out', async () => {
    const { server, devices } = await devicesOf(2);
    const word = await add(devices[0]!.db, 'Tag', 'gün');
    await settleAll(devices);
    await deleteWord(devices[0]!.db, word.id);
    await setFavorite(devices[1]!.db, word.id, true, T0);
    await settleAll(devices);
    const { db } = devices[1]!;
    await disconnect(db, 'keep');
    expect(await listHeld(db)).toMatchObject([{ why: 'deleted', word: { term: 'Tag' } }]);
    server.account('other');
    await connect(db, 'other', 'join');
    await devices[1]!.sync(server.transport('other'));
    expect([...server.dump('other').keys()].some((key) => key.startsWith('words/'))).toBe(false);
  });

  it('open a new device in the language with the most words, and leave a chosen one alone', async () => {
    const { server, device, db } = await signedIn();
    for (const term of ['day', 'night']) await add(db, term, 'x', { language: 'en' });
    await device.sync();
    const fresh = await openDatabase({ name: uniqueDbName() });
    await connect(fresh, USER, 'join');
    const { synchronize } = await import('../src/data/sync/engine');
    await synchronize(fresh, server.transport(USER));
    expect([await readLearningLanguage(fresh), (await readOnboarding(fresh))?.via]).toEqual(['en', 'restore']);
    expect(await readLearningLanguage(db)).toBe('de');
  });
});

describe('restoring and resetting', () => {
  const start = async () => {
    const { server, devices } = await devicesOf(2);
    const { db } = devices[0]!;
    const word = await add(db, 'Tag', 'gün');
    await reviewOf(db, word, 'to_meaning', T0 + 1);
    await settleAll(devices);
    const file = await backupOf(db, T0 + HOUR);
    await add(db, 'Nacht', 'gece');
    await updateWord(db, word.id, { ...draftOf(word), plural: 'Tage' }, T0 + 2);
    await settleAll(devices);
    return { server, devices, db, word, file };
  };

  it('on this device alone leaves the account as it is', async () => {
    const { server, db, file } = await start();
    const there = server.dump(USER);
    await restoreBackup(db, file, T0 + 2 * HOUR);
    expect([await db.words.count(), await db.sync.count()]).toEqual([1, 0]);
    expect(server.dump(USER)).toEqual(there);
  });

  it('on all devices sends the difference, and only that', async () => {
    const { server, devices, db, word, file } = await start();
    await restoreEverywhere(db, file, T0 + 2 * HOUR);
    expect((await db.sync.toArray()).filter(isNote).map((note) => note.key.split('/')[0]).sort()).toEqual(['words', 'words']);
    await settleAll(devices);
    expect(await devices[1]!.db.words.toArray()).toEqual([word]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('does not undo a repaired clock', async () => {
    const { server, devices } = await devicesOf(2);
    const { db } = devices[0]!;
    const word = await add(db, 'Tag', 'gün');
    await reviewOf(db, word, 'to_meaning', server.now + 300 * DAY);
    const file = await backupOf(db, server.now);
    await repairFutureRecords(db, server.now);
    await devices[0]!.sync();
    const repaired = await db.reviewLogs.toArray();
    await restoreEverywhere(db, file, server.now);
    expect(await db.reviewLogs.toArray()).toEqual(repaired);
    expect(await unexplained(db)).toEqual([]);
    expect(await devices[0]!.sync()).toMatchObject({ status: 'done', waiting: [] });
    await settleAll(devices);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('of everything empties this device, or all when asked', async () => {
    const { server, devices, db } = await start();
    const there = server.dump(USER);
    await resetAllData(db);
    expect([await db.words.count(), await db.sync.count()]).toEqual([0, 0]);
    expect(server.dump(USER)).toEqual(there);
    await resetAllData(devices[1]!.db, [], 'account');
    await devices[1]!.sync();
    expect(server.dump(USER).size).toBe(0);
  });

  /**
   * One of 140 simulated restores once left a member that pointed at a list the cloud did not have. A restore on one
   * device removed a file's source while another had just made the list of that file, unsent. The source went, the list
   * stayed, and the server of the time said yes before it noticed the broken link and undid the whole request.
   */
  it('keeps a source that a list made elsewhere still needs', async () => {
    const { server, devices } = await devicesOf(2);
    const [a, b] = [devices[0]!, devices[1]!];
    const file = await backupOf(a.db, T0);
    const read = (db: AppDatabase, at: number, term: string, collections?: { pdfName: string }) =>
      commitImport(db, { source: { language: 'de', fileName: 'a.pdf', fileHash: 'h' }, drafts: [blankDraft('r', at, { page: 1, term, meaning: 'x' })], target: { kind: 'none' }, collections }, T0 + at);
    // Known everywhere, without a list.
    await read(a.db, 1, 'eins');
    await settleAll(devices);
    await restoreEverywhere(a.db, file, T0 + 2);
    await a.sync();
    // Unsent on the other device: a list of that file, with a word in it.
    await read(b.db, 3, 'zwei', { pdfName: 'a.pdf' });
    const outcome = await b.sync();
    expect(outcome).toMatchObject({ status: 'done', waiting: [] });
    await settleAll(devices);
    expect(server.refusals).toEqual([]);
    const { db } = a;
    expect([await db.sources.count(), await db.collections.count(), await db.collectionMembers.count(), (await db.words.toArray()).map((word) => word.term)]).toEqual([1, 1, 1, ['zwei']]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('keeps an unsent answer beside the same one that came back for another word', async () => {
    const { server, devices } = await devicesOf(2);
    const [a, b] = [devices[0]!, devices[1]!];
    const [first, second] = [await add(a.db, 'eins', 'x'), await add(a.db, 'zwei', 'y')];
    await settleAll(devices);
    // One id, two words: a restored or brought back copy of an answer from before two words became one.
    const log = answer(first.id, T0 + 1);
    await a.db.reviewLogs.add(log);
    await b.db.reviewLogs.add({ ...log, wordId: second.id });
    await settleAll(devices);
    expect(server.refusals).toEqual([]);
    expect((await b.db.reviewLogs.toArray()).map(({ wordId }) => wordId).sort()).toEqual([first.id, second.id].sort());
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  /** What hung on it went with it and is named nowhere, so a device that hears of both at once has to work that out. */
  it.each(['away meanwhile', 'with an unsent addition'])('brings a list and a source back as they were in the file, also on a device that was %s', async (how) => {
    const { server, devices } = await devicesOf(2);
    const [a, b] = [devices[0]!, devices[1]!];
    const words = [await add(a.db, 'eins', 'x'), await add(a.db, 'zwei', 'x'), await add(a.db, 'drei', 'x')];
    const without = await backupOf(a.db, T0);
    const read = (page: number, term: string) => commitImport(a.db, { source: { language: 'de', fileName: 'a.pdf', fileHash: 'h' }, drafts: [blankDraft('r', page, { page, term, meaning: 'x' })], target: { kind: 'none' } }, T0 + page);
    const list = await createCustomCollection(a.db, 'Mine', T0, 'de');
    await addWordsToCollection(a.db, list.id, [words[0]!.id], T0);
    await read(1, 'eins');
    const early = await backupOf(a.db, T0);
    await addWordsToCollection(a.db, list.id, [words[1]!.id], T0);
    await read(2, 'zwei');
    await settleAll(devices);
    expect([await b.db.collectionMembers.count(), await b.db.importRows.count()]).toEqual([2, 2]);

    for (const file of [without, early]) {
      await restoreEverywhere(a.db, file, T0 + 1);
      await a.sync();
    }
    const unsent = how === 'with an unsent addition';
    if (unsent) await addWordsToCollection(b.db, list.id, [words[2]!.id], T0 + 2);
    await settleAll(devices);
    expect(await expectAgreement(server, devices)).toEqual([]);
    expect((await b.db.collectionMembers.toArray()).map((member) => member.wordId).sort()).toEqual([words[0]!.id, ...(unsent ? [words[2]!.id] : [])].sort());
    expect((await b.db.importRows.toArray()).map((row) => row.wordId)).toEqual([words[0]!.id]);
  });
});

describe('backups', () => {
  it('hold no trace of synchronization, and refuse a file that does', async () => {
    const { devices } = await devicesOf(1);
    const { db } = devices[0]!;
    await add(db, 'Tag', 'gün');
    const file = await createBackup(db, T0);
    expect(Object.keys(file.tables)).not.toContain('sync');
    expect([file.backupVersion, file.schemaVersion]).toEqual([1, 1]);
    expect(JSON.stringify(file)).not.toContain(USER);
    expect(parseBackup(JSON.stringify({ ...file, tables: { ...file.tables, sync: [] } }))).toMatchObject({ ok: false, errors: [{ code: 'unknown_field' }] });
  });
});

describe('languages', () => {
  it('are nowhere named in the engine, so another needs no change here', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    for (const folder of ['src/core/sync', 'src/data/sync']) {
      for (const file of readdirSync(folder)) {
        const code = readFileSync(`${folder}/${file}`, 'utf8');
        expect(code, `${folder}/${file}`).not.toMatch(/['"`](de|en|other)['"`]|German|English|\bder\b/);
      }
    }
  });

  it('stay in step side by side, each with lists, cards, answers and imports of its own', async () => {
    const { server, devices } = await devicesOf(2);
    for (const [at, language] of LEARNING_LANGUAGES.entries()) {
      const { db } = devices[at % 2]!;
      await createCustomCollection(db, 'Mine', T0, language);
      await commitImport(db, { source: { language, fileName: 'a.pdf', fileHash: 'same' }, drafts: [blankDraft('r', 0, { page: 1, term: 'Hand', meaning: 'el' })], target: { kind: 'none' }, collections: { pdfName: 'a.pdf' } }, T0);
      const word = (await db.words.where('language').equals(language).toArray())[0]!;
      await reviewOf(db, word, 'to_word', T0 + at + 1);
    }
    await settleAll(devices);
    const { db } = devices[0]!;
    const n = LEARNING_LANGUAGES.length;
    expect([await db.words.count(), await db.sources.count(), await db.collections.count(), await db.importRows.count(), await db.cards.count(), await db.reviewLogs.count()]).toEqual([n, n, 2 * n, n, n, n]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});
