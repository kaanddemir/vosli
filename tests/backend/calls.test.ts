import 'fake-indexeddb/auto';
import { describe, expect, inject, it } from 'vitest';
import { SCHEDULER_VERSION } from '../../src/core/scheduling/fsrs';
import { studyDayOf } from '../../src/core/studyDay';
import { blankDraft } from '../../src/core/importReview';
import { openDatabase } from '../../src/data/db';
import { commitImport } from '../../src/data/importCommit';
import { completeOnboarding } from '../../src/data/learningMeta';
import { connect } from '../../src/data/sync/account';
import { synchronize } from '../../src/data/sync/engine';
import type { Change, PushRequest, Transport } from '../../src/data/sync/transport';
import type { ScheduledLog, Word } from '../../src/data/types';
import { makeWord, T0, uniqueDbName } from '../support/fixtures';
import { uuid } from '../support/ids';
import { backupOf, differences, restoreEverywhere } from '../support/syncDevices';
import { add } from '../support/syncPair';
import { call, dumpOf, localTransport } from './http';
import { admin, newAccount, tokenOf } from './local';

const local = inject('backend');
const signal = new AbortController().signal;
const DAY = 86_400_000;

async function account() {
  const userId = await newAccount(local);
  const transport = localTransport(local, userId);
  let seen = 0;
  /** Sends as a device that has seen everything. */
  const send = async (changes: Change[], more: Partial<PushRequest> = {}) => {
    const answer = await transport.push({ format: 1, seen, changes, ...more }, signal);
    if (answer.status === 'ok') seen = answer.rev;
    return answer;
  };
  const raw = (name: 'pull' | 'push', body: BodyInit) => call({ url: local.url, token: tokenOf(userId) }, name, body);
  const pull = async (after = 0) => {
    const answer = await transport.pull({ format: 1, after }, signal);
    if (answer.status !== 'ok') throw new Error(answer.status);
    return answer;
  };
  return { userId, transport, send, raw, pull, usage: async () => JSON.parse(await admin(local, `select row_to_json(u) from vosli.usage u where user_id = '${userId}'`)) as Record<'requests' | 'sent' | 'received', number> };
}
const put = (record: Word): Change => ({ table: 'words', record });
const gone = (table: Change['table'], key: string): Change => ({ table, key, deleted: true });
const day = makeWord(uuid('day'), 'Tag', null, 'gün');
const night = makeWord(uuid('night'), 'Nacht', null, 'gece');
const answer = (id: string, wordId: string, at = T0): ScheduledLog => ({ id: uuid(id), mode: 'scheduled', wordId, track: 'to_meaning', at, day: studyDayOf(at), result: 'correct', grade: 'good', schedulerVersion: SCHEDULER_VERSION });

describe('revisions', () => {
  it('let a request in only from a device that has seen everything', async () => {
    const { send, transport, userId } = await account();
    expect(await send([put(day), put(night)])).toMatchObject({ status: 'ok', rev: 2 });
    const before = await dumpOf(local, userId);
    const late = { format: 1, seen: 0, changes: [put({ ...day, plural: 'x' })] };
    // Repeated, late, or from the future: nothing is written twice.
    for (const seen of [0, 1, 3]) expect(await transport.push({ ...late, seen }, signal)).toEqual({ status: 'stale', rev: 2 });
    expect(await dumpOf(local, userId)).toEqual(before);
  });

  it('give one of several at the same moment the right of way', async () => {
    const { transport, userId } = await account();
    await transport.pull({ format: 1, after: 0 }, signal);
    const both = await Promise.all([transport.push({ format: 1, seen: 0, changes: [put(day)] }, signal), transport.push({ format: 1, seen: 0, changes: [put(night)] }, signal)]);
    expect(both.map(({ status }) => status).sort()).toEqual(['ok', 'stale']);
    expect((await dumpOf(local, userId)).size).toBe(1);
  });

  it('come in order, page by page, and a page that ends begins the next', async () => {
    const { send, pull } = await account();
    const words = Array.from({ length: 4500 }, (_, at) => makeWord(crypto.randomUUID(), `wort${at}`, null, 'x'));
    for (let at = 0; at < words.length; at += 1500) await send(words.slice(at, at + 1500).map(put));
    const sizes: number[] = [];
    const revs: number[] = [];
    for (let after = 0; ; ) {
      const page = await pull(after);
      sizes.push(page.rows.length);
      revs.push(...page.rows.map(({ rev }) => rev));
      if (!page.more) break;
      after = page.rows.at(-1)!.rev;
    }
    expect(sizes).toEqual([2000, 2000, 500]);
    expect(revs).toEqual(Array.from({ length: 4500 }, (_, at) => at + 1));
  });
});

describe('a record', () => {
  it('comes back as it was sent: null is null and absent is absent', async () => {
    const { send, pull, userId } = await account();
    const source = { id: uuid('s'), language: 'de' as const, fileName: 'a "b".pdf', fileHash: 'h', importedAt: T0 };
    const list = { id: uuid('c'), language: 'de' as const, kind: 'pdf' as const, name: 'Ünite\n1', position: 0, sourceId: source.id, createdAt: T0 };
    const records: Change[] = [
      { table: 'sources', record: source },
      put({ ...day, meanings: [], pos: 'noun', article: 'der', identityKey: 'Tag|der', favoritedAt: 0 }),
      put({ ...night, term: 'e\u0301 😀 \\ " \u0001', identityKey: '\u00e9 😀 \\ " \u0001|' }),
      { table: 'collections', record: list },
      { table: 'collectionMembers', record: { collectionId: list.id, wordId: day.id, addedAt: T0 } },
      { table: 'importRows', record: { sourceId: source.id, page: 1, rowIndex: 2, wordId: day.id } },
      { table: 'importRows', record: { sourceId: source.id, page: 1, rowIndex: 3, wordId: day.id, extracted: { term: '', article: '', meaning: 'x' } } },
      { table: 'cards', record: { wordId: day.id, track: 'article', schedulerVersion: 'vosli-v9/unknown', fsrs: { stability: 0.1 + 0.2, difficulty: 2.11810397, state: 2, learningStep: 0, dueAt: T0 + 36_500 * DAY, lastReviewAt: T0, lastReviewDay: studyDayOf(T0) } } },
      { table: 'cards', record: { wordId: day.id, track: 'to_word', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: T0, lastReviewAt: null, lastReviewDay: null } } },
      { table: 'reviewLogs', record: answer('l1', day.id) },
      { table: 'reviewLogs', record: { ...answer('l2', day.id), hinted: true, retry: true, wasNew: true } },
      { table: 'reviewLogs', record: { id: uuid('l3'), mode: 'practice', wordId: day.id, track: 'to_word', at: T0, result: 'also_valid' } },
      { table: 'reviewLogs', record: { id: uuid('l4'), mode: 'reset', wordId: day.id, track: 'to_word', at: T0 } },
      { table: 'meta', record: { key: 'dailyGoal', value: 'strong' } },
      { table: 'meta', record: { key: 'goalHistory', value: [{ day: 1, at: 5, goal: 'light' }] } },
      { table: 'meta', record: { key: 'dictionaryDismissals', value: [] } },
    ];
    expect(await send(records)).toMatchObject({ status: 'ok', rev: records.length });
    const back = (await pull()).rows.map(({ rev: _, ...change }) => change);
    expect(back).toEqual(records);
    // Empty fields are told apart by name too, which toEqual does not do.
    expect(back.map((change) => Object.keys((change as { record: object }).record).sort())).toEqual(records.map((change) => Object.keys((change as { record: object }).record).sort()));
    // Only what changed comes, one setting without the others.
    await send([{ table: 'meta', record: { key: 'dailyGoal', value: null } }]);
    expect((await pull(records.length)).rows).toMatchObject([{ table: 'meta', record: { key: 'dailyGoal', value: null } }]);
    await send([gone('meta', 'goalHistory')]);
    expect((await dumpOf(local, userId)).has('meta/goalHistory')).toBe(false);
  });

  it('of an answer changes only in its moment and day', async () => {
    const { send, userId } = await account();
    const log = answer('l', day.id, T0 + DAY);
    await send([put(day), put(night), { table: 'reviewLogs', record: log }]);
    const right = { ...log, at: T0, day: studyDayOf(T0) };
    expect(await send([{ table: 'reviewLogs', record: right }])).toMatchObject({ status: 'ok' });
    const changes: Partial<ScheduledLog>[] = [{ wordId: night.id }, { track: 'to_word' }, { result: 'typo' }, { grade: 'hard' }, { schedulerVersion: 'x' }, { hinted: true }, { retry: true }, { wasNew: true }];
    for (const change of changes) expect(await send([{ table: 'reviewLogs', record: { ...right, ...change } }]), JSON.stringify(change)).toEqual({ status: 'refused', code: 'invalid', record: { table: 'reviewLogs', key: log.id } });
    expect((await dumpOf(local, userId)).get(`reviewLogs/${log.id}`)).toEqual(right);
  });

  it('dated ahead waits, while a card may be due in a hundred years', async () => {
    const { send } = await account();
    const now = Date.now();
    expect(await send([put({ ...day, updatedAt: now + DAY + 60_000 })])).toEqual({ status: 'refused', code: 'future', record: { table: 'words', key: day.id } });
    expect(await send([put({ ...day, updatedAt: now + DAY - 60_000, createdAt: now + 900 * DAY, favoritedAt: now + 900 * DAY })])).toMatchObject({ status: 'ok' });
    expect(await send([{ table: 'reviewLogs', record: answer('l', day.id, now + DAY + 60_000) }])).toMatchObject({ code: 'future' });
  });
});

describe('links', () => {
  it('are whole before a request succeeds, in one language, and a refused one leaves nothing', async () => {
    const { send, userId, pull } = await account();
    const english = makeWord(uuid('hand'), 'hand', null, 'el', 'en');
    const list = { id: uuid('c'), language: 'de' as const, kind: 'custom' as const, name: 'x', position: 0, sourceId: null, createdAt: T0 };
    const source = { id: uuid('s'), language: 'en' as const, fileName: 'x', fileHash: 'h', importedAt: T0 };
    await send([put(day), put(english), { table: 'collections', record: list }, { table: 'sources', record: source }]);
    const before = await dumpOf(local, userId);
    const member = { collectionId: list.id, wordId: day.id, addedAt: T0 };
    const other = put({ ...day, plural: 'Tage' });
    const tries: [Change, string][] = [
      [{ table: 'collectionMembers', record: { ...member, collectionId: uuid('no') } }, 'broken_link'],
      [{ table: 'collectionMembers', record: { ...member, wordId: uuid('no') } }, 'broken_link'],
      [{ table: 'collectionMembers', record: { ...member, wordId: english.id } }, 'invalid'],
      [{ table: 'importRows', record: { sourceId: source.id, page: 0, rowIndex: 0, wordId: day.id } }, 'invalid'],
      [{ table: 'importRows', record: { sourceId: uuid('no'), page: 0, rowIndex: 0, wordId: day.id } }, 'broken_link'],
      [{ table: 'collections', record: { ...list, id: uuid('p'), kind: 'pdf', sourceId: source.id } }, 'invalid'],
      [{ table: 'collections', record: { ...list, id: uuid('p'), kind: 'pdf', sourceId: uuid('no') } }, 'broken_link'],
      [{ table: 'cards', record: { wordId: english.id, track: 'article', schedulerVersion: 'x', fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: T0, lastReviewAt: null, lastReviewDay: null } } }, 'invalid'],
      [{ table: 'reviewLogs', record: { id: uuid('l'), mode: 'reset', wordId: english.id, track: 'article', at: T0 } }, 'invalid'],
      [{ table: 'words', record: { ...english, language: 'other' } }, 'invalid'],
      [{ table: 'collections', record: { ...list, language: 'en' } }, 'invalid'],
    ];
    for (const [change, code] of tries) expect(await send([other, change]), JSON.stringify(change)).toMatchObject({ status: 'refused', code, record: { table: change.table } });
    expect(await dumpOf(local, userId)).toEqual(before);
    expect((await pull()).rev).toBe(4);
  });

  it('take along what hangs on a deleted record, and what comes back comes without it', async () => {
    const { send, userId, pull } = await account();
    const source = { id: uuid('s'), language: 'de' as const, fileName: 'x', fileHash: 'h', importedAt: T0 };
    const list = { id: uuid('c'), language: 'de' as const, kind: 'pdf' as const, name: 'x', position: 0, sourceId: source.id, createdAt: T0 };
    const all: Change[] = [{ table: 'sources', record: source }, put(day), put(night), { table: 'collections', record: list }, { table: 'collectionMembers', record: { collectionId: list.id, wordId: day.id, addedAt: T0 } }, { table: 'importRows', record: { sourceId: source.id, page: 0, rowIndex: 0, wordId: day.id } }, { table: 'reviewLogs', record: answer('l', day.id) }];
    await send(all);
    // The failure of the restores: a source goes that a list still needs.
    expect(await send([gone('sources', source.id)])).toMatchObject({ status: 'refused', code: 'broken_link' });
    const { rev } = await pull();
    expect(await send([gone('words', day.id)])).toMatchObject({ status: 'ok' });
    expect([...(await dumpOf(local, userId)).keys()].sort()).toEqual([`collections/${list.id}`, `sources/${source.id}`, `words/${night.id}`].sort());
    expect((await pull(rev)).rows).toEqual([{ table: 'words', key: day.id, deleted: true, rev: rev + 1 }]);
    // Gone and back in one request, and the deletion stays known, before what followed it.
    expect(await send([gone('collections', list.id), gone('sources', source.id), put(day), { table: 'sources', record: source }, { table: 'collections', record: list }])).toMatchObject({ status: 'ok' });
    const rows = (await pull(rev)).rows.map((row) => `${row.table}${'deleted' in row ? ' gone' : ''}`);
    expect(rows).toEqual(['words gone', 'collections gone', 'sources gone', 'words', 'sources', 'collections']);
    expect((await dumpOf(local, userId)).size).toBe(4);
  });

  it('let two words exchange their names, and never hold one name twice', async () => {
    const { send } = await account();
    await send([put(day), put(night)]);
    const swap = (word: Word, by: Word) => put({ ...word, term: by.term, identityKey: by.identityKey });
    expect(await send([swap(day, night)])).toEqual({ status: 'refused', code: 'duplicate', record: { table: 'words', key: day.id } });
    expect(await send([swap(day, night), swap(night, day)])).toMatchObject({ status: 'ok' });
    // The same name in another language is another word.
    expect(await send([put({ ...makeWord(uuid('en'), 'Tag', null, 'x', 'en') })])).toMatchObject({ status: 'ok' });
    const source = { id: uuid('s'), language: 'de' as const, fileName: 'x', fileHash: 'h', importedAt: T0 };
    expect(await send([{ table: 'sources', record: source }, { table: 'sources', record: { ...source, id: uuid('s2'), language: 'en' } }])).toMatchObject({ status: 'ok' });
    expect(await send([{ table: 'sources', record: { ...source, id: uuid('s3') } }])).toMatchObject({ code: 'duplicate' });
  });

  it('survive a restore on one device while another still needs a source', async () => {
    const { userId, transport } = await account();
    const devices = [];
    for (let at = 0; at < 2; at++) {
      const db = await openDatabase({ name: uniqueDbName() });
      await completeOnboarding(db, 'de', T0);
      await connect(db, userId, 'join');
      devices.push(db);
    }
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    const read = (db: typeof a, at: number, term: string, collections?: { pdfName: string }) =>
      commitImport(db, { source: { language: 'de', fileName: 'a.pdf', fileHash: 'h' }, drafts: [blankDraft('r', at, { page: 1, term, meaning: 'x' })], target: { kind: 'none' }, ...(collections ? { collections } : {}) }, T0 + at);
    const file = await backupOf(a, T0);
    await read(a, 1, 'eins');
    for (const db of [a, b]) await synchronize(db, transport);
    await restoreEverywhere(a, file, T0 + 2);
    await synchronize(a, transport);
    await read(b, 3, 'zwei', { pdfName: 'a.pdf' });
    for (const db of [b, a, b]) expect(await synchronize(db, transport)).toMatchObject({ status: 'done', waiting: [] });
    expect(transport.refusals).toEqual([]);
    const cloud = { dump: () => dumpOf(local, userId) };
    for (const db of [a, b]) expect(await differences(db, cloud, userId)).toEqual([]);
    expect([await a.sources.count(), await a.collections.count(), await a.collectionMembers.count()]).toEqual([1, 1, 1]);
  });
});

describe('limits', () => {
  it('are one counter for reading, writing and whatever is refused', async () => {
    const { raw, send, pull, usage, transport } = await account();
    await pull();
    await send([put(day)]);
    const BAD = ['', '{', 'null', '[]', '{}', '{"format":1}', '{"format":1,"seen":1,"changes":[]}', '{"format":1,"seen":1,"changes":[null]}', '{"format":1,"seen":1,"changes":{}}', '{"format":1,"seen":-1,"changes":[1]}', '{"format":1,"seen":1,"changes":[{"table":"libraries","record":{}}]}', '{"format":1,"seen":1,"changes":[{"table":"words","key":"x","deleted":true}]}', '{"format":1,"seen":1,"changes":[{"table":"words","record":{"term":"\\u0000"}}]}', new Uint8Array([0, 255, 1]), `{"format":1,"seen":1,"changes":${'['.repeat(20_000)}`];
    for (const body of BAD) {
      const response = await raw('push', body);
      expect([response.status, await response.json()], String(body).slice(0, 80)).toMatchObject([422, { status: 'refused', code: 'invalid' }]);
    }
    for (const body of ['', '{', '{"format":1,"after":-1}', '{"format":1,"after":0,"user_id":"x"}', new Uint8Array([0])]) expect((await raw('pull', body)).status).toBe(422);
    expect(await (await raw('pull', '{"format":2,"after":0}')).json()).toEqual({ status: 'format' });
    expect(await (await raw('push', '{"format":2,"anything":0}')).json()).toEqual({ status: 'format' });
    expect((await usage()).requests).toBe(2 + BAD.length + 5 + 2);
    // Nobody waits here: the rest of the window at once, reading and writing alike.
    const left = 300 - (await usage()).requests;
    for (let at = 0; at < left; at++) expect((await raw(at % 2 ? 'pull' : 'push', '{')).status).not.toBe(429);
    for (const name of ['pull', 'push'] as const) {
      const response = await raw(name, '{"format":1,"after":0}');
      expect([response.status, await response.json()]).toMatchObject([429, { status: 'wait', reason: 'usage' }]);
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(Number(response.headers.get('retry-after'))).toBeLessThanOrEqual(300);
    }
    // Another window, and it goes on by itself.
    await admin(local, `update vosli.usage set five_minutes = five_minutes - 1 where user_id = '${transport.userId}'`);
    expect(await transport.pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'ok' });
    expect((await usage()).requests).toBe(1);
  });

  it('count bytes as they arrive and as they leave, by the day in UTC', async () => {
    const { raw, usage, userId, transport, send } = await account();
    const body = JSON.stringify({ format: 1, seen: 0, changes: [put({ ...day, meanings: ['ğüş 😀'] })] });
    await raw('push', body);
    const before = await usage();
    expect(before).toMatchObject({ sent: new TextEncoder().encode(body).length, received: 0 });
    const page = await (await raw('pull', '{"format":1,"after":0}')).text();
    expect((await usage()).received).toBe(new TextEncoder().encode(page).length);
    for (const [column, most] of [['sent', 300_000_000], ['received', 500_000_000]] as const) {
      await admin(local, `update vosli.usage set ${column} = ${most + 1} where user_id = '${userId}'`);
      const answer = await transport.pull({ format: 1, after: 0 }, signal);
      expect(answer).toMatchObject({ status: 'wait', reason: 'usage' });
      const midnight = (Math.floor(Date.now() / DAY) + 1) * DAY;
      expect(Math.abs((answer as { after: number }).after - (midnight - Date.now()))).toBeLessThan(5000);
      expect(await send([put(night)])).toMatchObject({ status: 'wait' });
      await admin(local, `update vosli.usage set day = day - 1 where user_id = '${userId}'`);
      expect(await transport.pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'ok' });
    }
    // Deleting an account is never held up by them.
    await admin(local, `update vosli.usage set sent = 9000000000 where user_id = '${userId}'; delete from auth.users where id = '${userId}'`);
  });

  it('let one request work and one wait, and turn any other away at once', { timeout: 20_000 }, async () => {
    const { userId, transport, usage } = await account();
    await transport.pull({ format: 1, after: 0 }, signal);
    const lock = (seconds: number) => admin(local, `begin; select pg_advisory_xact_lock(hashtextextended('vosli work ${userId}', 0)); select pg_sleep(${seconds}); commit`);
    const timed = async () => {
      const from = performance.now();
      const { status } = await transport.pull({ format: 1, after: 0 }, signal);
      return { status, ms: performance.now() - from };
    };
    const run = async (seconds: number) => {
      const working = lock(seconds);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const answers = await Promise.all([timed(), timed(), timed(), timed()]);
      await working;
      return answers.sort((x, y) => x.ms - y.ms);
    };
    // The one that waits gets its turn, or gives up after two seconds. Its place is free again either way.
    const short = await run(1.2);
    expect(short.map(({ status }) => status)).toEqual(['wait', 'wait', 'wait', 'ok']);
    expect(short[2]!.ms).toBeLessThan(500);
    const long = await run(3);
    expect(long.map(({ status }) => status)).toEqual(['wait', 'wait', 'wait', 'wait']);
    expect(long[3]!.ms).toBeGreaterThan(1900);
    expect(long[3]!.ms).toBeLessThan(2700);
    expect(await admin(local, "select count(*) from pg_locks where locktype = 'advisory'")).toBe('0');
    expect((await run(1))[3]!.status).toBe('ok');
    expect((await usage()).requests).toBe(3);
    // Another account is not held up.
    const working = lock(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const other = await account();
    expect(await other.pull()).toMatchObject({ status: 'ok' });
    await working;
  });

  it('refuse a body above 4 MB and a setting above 1 MB, and take each at its limit', async () => {
    const { raw, send, usage, pull } = await account();
    const setting = (bytes: number): Change => ({ table: 'meta', record: { key: 'dictionaryDismissals', value: ['x'.repeat(bytes - '{"key":"dictionaryDismissals","value":[""]}'.length)] } });
    expect(await send([setting(1_000_000)])).toMatchObject({ status: 'ok' });
    expect(await send([setting(1_000_001)])).toEqual({ status: 'refused', code: 'too_large', record: { table: 'meta', key: 'dictionaryDismissals' } });
    const body = (bytes: number) => {
      const text = JSON.stringify({ format: 1, seen: 1, changes: [put(day)] });
      return text + ' '.repeat(bytes - new TextEncoder().encode(text).length);
    };
    const sent = (await usage()).sent;
    expect((await raw('push', body(4_000_001))).status).toBe(422);
    expect((await usage()).sent).toBe(sent + 4_000_001);
    expect((await raw('push', body(4_000_000))).status).toBe(200);
    // At least one record comes, however large, and a page ends before 4 MB.
    const big = Array.from({ length: 100 }, (_, at) => makeWord(crypto.randomUUID(), `w${at}`, null, 'x')).map((word) => put({ ...word, meanings: Array.from({ length: 30 }, () => 'y'.repeat(1990)) }));
    for (const part of [big.slice(0, 50), big.slice(50)]) await raw('push', JSON.stringify({ format: 1, seen: (await pull()).rev, changes: part }));
    const text = await (await raw('pull', '{"format":1,"after":0}')).text();
    expect(text.length).toBeLessThan(4_000_200);
    expect(JSON.parse(text)).toMatchObject({ more: true });
  });

  it('put a group larger than a request together from its parts, and show nothing before the last', { timeout: 60_000 }, async () => {
    const { send, pull, transport, userId } = await account();
    const db = await openDatabase({ name: uniqueDbName() });
    await completeOnboarding(db, 'de', T0);
    const word = await add(db, 'oft', 'sık');
    await db.reviewLogs.bulkAdd(Array.from({ length: 18_000 }, (_, at) => ({ ...answer('x', word.id, T0 + at), id: crypto.randomUUID() })));
    await connect(db, userId, 'join');
    const seen: number[] = [];
    const watching: Transport = { ...transport, push: async (request, stop) => {
      const result = await transport.push(request, stop);
      if (request.transfer) seen.push(Number(await admin(local, `select count(*) from vosli.review_logs where user_id = '${userId}'`)));
      return result;
    } };
    expect(await synchronize(db, watching)).toMatchObject({ status: 'done', waiting: [] });
    expect(seen.length).toBeGreaterThan(3);
    expect([new Set(seen.slice(0, -1)), seen.at(-1)]).toEqual([new Set([0]), 18_000]);
    expect(await differences(db, { dump: () => dumpOf(local, userId) }, userId)).toEqual([]);
    expect(await admin(local, `select count(*) from vosli.transfer_parts where user_id = '${userId}'`)).toBe('0');
    // One that misses a part is refused, and an old one is dropped.
    const { rev } = await pull();
    const part = (at: number, last: boolean) => transport.push({ format: 1, seen: rev, changes: [put(day)], transfer: { id: uuid('t'), part: at, last } }, signal);
    expect(await part(0, false)).toMatchObject({ status: 'ok', rev });
    expect(await part(2, true)).toMatchObject({ status: 'refused', code: 'invalid' });
    await admin(local, `update vosli.transfer_parts set arrived_at = now() - interval '2 days' where user_id = '${userId}'`);
    expect(await part(1, false)).toMatchObject({ status: 'ok' });
    expect(await admin(local, `select string_agg(part::text, ',') from vosli.transfer_parts where user_id = '${userId}'`)).toBe('1');
    await send([]);
  });

  it('set nothing for the number of words, lists, languages or answers', async () => {
    const text = await admin(local, 'select vosli.limits()');
    expect(text).toBe('(300,300000000,500000000,2000,4000000,1000000,12000000,2000,4000000,20000000,200000000)');
  });
});

describe('the administrator', () => {
  it('sees sizes and counts of large accounts, and how full the database is', async () => {
    const { send, userId } = await account();
    await send([put(day), put(night)]);
    const row = await admin(local, `select bytes > 1000, share from vosli.large_accounts(0) where user_id = '${userId}'`, 'postgres');
    expect(row).toBe('t|0.000');
    expect(await admin(local, 'select count(*) from vosli.large_accounts()', 'postgres')).toBe('0');
    expect(await admin(local, 'select is_warning from vosli.capacity()', 'postgres')).toBe('f');
    await admin(local, `update vosli.project set settings = '{"database_warn_bytes": 1000}' where is_only`, 'postgres');
    expect(await admin(local, 'select is_warning, is_full from vosli.capacity()', 'postgres')).toBe('t|f');
    await admin(local, "update vosli.project set settings = '{}' where is_only", 'postgres');
  });
});
