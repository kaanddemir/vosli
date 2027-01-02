import { afterEach, describe, expect, inject, it } from 'vitest';
import type { SyncTable } from '../../src/data/sync/records';
import type { Change } from '../../src/data/sync/transport';
import { makeWord } from '../support/fixtures';
import { uuid } from '../support/ids';
import { call, dumpOf, localTransport } from './http';
import { admin, newAccount, tokenOf } from './local';

/** What guards the whole project. Each test tells the database that it is fuller or busier than it is. */
const local = inject('backend');
const signal = new AbortController().signal;
const TODAY = 'vosli.present() / 86400000';
const word = (id: string): Change => ({ table: 'words', record: makeWord(uuid(id), id, null, 'x') });
const stale = () => admin(local, "update vosli.project set checked_at = '-infinity'");
/** As if it had just been looked at, with this result. */
const found = (values: string) => admin(local, `update vosli.project set checked_at = now() + interval '1 minute', ${values}`);
const health = async () => ((await (await fetch(`${local.url}/rpc/health`, { method: 'POST' })).json()) as { status: string }).status;
const alerts = async () => (await admin(local, 'select about from vosli.alerts() order by 1', 'postgres')).split('\n').filter(Boolean);

afterEach(async () => {
  await admin(local, "delete from auth.users; delete from vosli.gone_usage; delete from vosli.traffic; update vosli.project set checked_at = '-infinity', bytes = 0, day_received = 0, month_received = 0, needs_look = false");
});

describe('a full database', () => {
  it('takes nothing more, and still gives everything and deletes accounts', async () => {
    const userId = await newAccount(local);
    const transport = localTransport(local, userId);
    expect(await transport.push({ format: 1, seen: 0, changes: [word('a')] }, signal)).toMatchObject({ status: 'ok' });
    await found('bytes = 450000000');
    expect(await transport.push({ format: 1, seen: 1, changes: [word('b')] }, signal)).toEqual({ status: 'wait', reason: 'full', after: 3_600_000 });
    expect(await transport.pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'ok', rev: 1 });
    const session = { url: local.url, token: tokenOf(userId, { amr: [{ method: 'oauth', timestamp: Math.floor(Date.now() / 1000) }] }) };
    expect(await (await call(session, 'delete_account', '{}', { headers: { 'content-type': 'application/json' } })).json()).toEqual({ status: 'ok' });
    // Room again, and it goes on by itself: the size is measured, not remembered.
    await stale();
    expect(await localTransport(local, await newAccount(local)).push({ format: 1, seen: 0, changes: [word('b')] }, signal)).toMatchObject({ status: 'ok' });
    expect(Number(await admin(local, 'select bytes from vosli.project'))).toBeGreaterThan(5_000_000);
  });

  it('lets in what only takes away, and nothing that could fill it further', async () => {
    const userId = await newAccount(local);
    const transport = localTransport(local, userId);
    const [a, b] = [uuid('a'), uuid('b')];
    const remove = (table: SyncTable, key: string): Change => ({ table, key, deleted: true });
    const put: Change[] = [
      word('a'), word('b'),
      { table: 'sources', record: { id: uuid('s'), language: 'de', fileName: 'a.pdf', fileHash: 'a'.repeat(64), importedAt: 1 } },
      { table: 'collections', record: { id: uuid('l'), language: 'de', kind: 'custom', name: 'L', position: 0, sourceId: null, createdAt: 1 } },
      { table: 'collectionMembers', record: { collectionId: uuid('l'), wordId: a, addedAt: 1 } },
      { table: 'importRows', record: { sourceId: uuid('s'), page: 1, rowIndex: 2, wordId: a } },
      { table: 'reviewLogs', record: { id: uuid('r'), mode: 'reset', wordId: a, track: 'to_word', at: 1 } },
      { table: 'cards', record: { wordId: a, track: 'to_word', schedulerVersion: 'vosli-v1', fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: 1, lastReviewAt: null, lastReviewDay: null } } },
    ];
    const first = await transport.push({ format: 1, seen: 0, changes: put }, signal);
    expect(first).toMatchObject({ status: 'ok', rev: 8 });
    await found('bytes = 450000000');
    const full = { status: 'wait', reason: 'full', after: 3_600_000 };
    const refused: Change[][] = [[word('b')], [remove('words', b), word('c')], [remove('words', uuid('never'))], [remove('words', b), remove('cards', `${b}/to_word`)]];
    for (const changes of refused) expect(await transport.push({ format: 1, seen: 8, changes }, signal)).toEqual(full);
    expect(await transport.push({ format: 1, seen: 8, changes: [remove('words', b)], transfer: { id: uuid('t'), part: 0, last: true } }, signal)).toEqual(full);
    expect(await transport.push({ format: 1, seen: 7, changes: [remove('words', b)] }, signal)).toEqual({ status: 'stale', rev: 8 });
    expect(await transport.push({ format: 1, seen: 8, changes: [remove('words', 'nonsense')] }, signal)).toMatchObject({ status: 'refused', code: 'invalid' });
    // Another account cannot remove what is not its own.
    expect(await localTransport(local, await newAccount(local)).push({ format: 1, seen: 0, changes: [remove('words', b)] }, signal)).toEqual(full);
    expect(await admin(local, `select count(*) from vosli.words where user_id = '${userId}'`)).toBe('2');
    const each = [remove('cards', `${a}/to_word`), remove('reviewLogs', uuid('r')), remove('importRows', `${uuid('s')}/1/2/${a}`), remove('collectionMembers', `${uuid('l')}/${a}`), remove('collections', uuid('l')), remove('sources', uuid('s')), remove('words', a), remove('meta', 'dailyGoal')];
    expect(await transport.push({ format: 1, seen: 8, changes: each }, signal)).toMatchObject({ status: 'ok', rev: 16 });
    // Said twice, as after an answer that was lost.
    expect(await transport.push({ format: 1, seen: 16, changes: [remove('words', a), remove('words', b)] }, signal)).toMatchObject({ status: 'ok', rev: 18 });
    expect((await dumpOf(local, userId)).size).toBe(0);
    // Held by the administrator, not even that.
    await admin(local, `update vosli.libraries set is_held = true where user_id = '${userId}'`, 'postgres');
    expect(await transport.push({ format: 1, seen: 18, changes: [remove('words', a)] }, signal)).toMatchObject({ status: 'wait', reason: 'busy' });
  });

  it('can be told of one account by the administrator, who may hold its writing alone', async () => {
    const [a, b] = [await newAccount(local), await newAccount(local)].map((id) => localTransport(local, id)) as [ReturnType<typeof localTransport>, ReturnType<typeof localTransport>];
    for (const one of [a, b]) await one.push({ format: 1, seen: 0, changes: [word('a')] }, signal);
    await admin(local, `update vosli.libraries set is_held = true where user_id = '${a.userId}'`, 'postgres');
    expect(await a.push({ format: 1, seen: 1, changes: [word('b')] }, signal)).toMatchObject({ status: 'wait' });
    expect(await a.pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'ok' });
    expect(await b.push({ format: 1, seen: 1, changes: [word('b')] }, signal)).toMatchObject({ status: 'ok' });
    // Not even the functions' own role can lift it.
    await expect(admin(local, `begin; select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${a.userId}"}', true); set local role vosli_sync; update vosli.libraries set is_held = false`)).rejects.toThrow('permission denied');
  });
});

describe('the traffic of all together', () => {
  const sums = () => admin(local, `select requests, received from vosli.days() where day >= ${TODAY} - 1 order by day`);

  it('is the sum of the accounts, those deleted today too, and of earlier days', async () => {
    const [a, b] = [await newAccount(local), await newAccount(local)];
    for (const id of [a, b]) await localTransport(local, id).pull({ format: 1, after: 0 }, signal);
    await admin(local, `update vosli.usage set received = 1000000, day_requests = 5; select vosli.remove_account('${a}'); insert into vosli.traffic values (${TODAY} - 5, 7, 0, 2000000), (${TODAY} - 40, 7, 0, 9000000)`);
    // However often it is looked at, nothing counts twice.
    for (let looks = 0; looks < 3; looks++) {
      await stale();
      expect(await health()).toBe('ok');
      expect(await sums()).toBe('10|2000000');
    }
    await stale();
    await localTransport(local, b).pull({ format: 1, after: 0 }, signal);
    // A thousand bytes for whatever surrounds an answer. The request that looks counts already.
    expect((await sums()).split('|')[0]).toBe('11');
    expect(await admin(local, 'select day_received, month_received from vosli.project')).toBe('2011000|4018000');
  });

  it('keeps all of a day that ended, also what came after the last look, whoever comes first the next day', async () => {
    const [a, b, c] = [await newAccount(local), await newAccount(local), await newAccount(local)];
    for (const id of [a, b, c]) await localTransport(local, id).pull({ format: 1, after: 0 }, signal);
    await stale();
    await health();
    // After that look, 400 MB each. Then midnight.
    await admin(local, `update vosli.usage set received = 400000000, day_requests = 5; update vosli.usage set day = day - 1; update vosli.traffic set day = day - 1`);
    expect(await sums()).toBe('15|1200000000');
    for (const id of [a, a, b]) {
      await stale();
      await localTransport(local, id).pull({ format: 1, after: 0 }, signal);
      expect((await sums()).split('\n')[0]).toBe('15|1200000000');
    }
    // One goes without having come again, and its day stays as well.
    await admin(local, `select vosli.remove_account('${c}')`);
    await stale();
    await health();
    expect((await sums()).split('\n').map((line) => line.split('|')[0])).toEqual(['15', '3']);
    expect(await admin(local, 'select count(*) from vosli.gone_usage')).toBe('0');
    expect(Number(await admin(local, 'select month_received from vosli.project'))).toBeGreaterThan(1_200_000_000);
  });

  it('gives each account less while the project runs short, and only then', async () => {
    const transport = localTransport(local, await newAccount(local));
    const pull = () => transport.pull({ format: 1, after: 0 }, signal);
    await pull();
    const used = (values: string) => admin(local, `update vosli.usage set ${values}`);
    const short = { status: 'wait', reason: 'usage' };
    await used('received = 200000001');
    await found('bytes = 449000000');
    expect(await pull()).toMatchObject({ status: 'ok' });
    for (const values of ['day_received = 500000000', 'day_received = 0, month_received = 3500000000']) {
      await used('received = 200000001');
      await found(`bytes = 0, ${values}`);
      expect(await pull()).toMatchObject(short);
      await used('received = 190000000');
      expect(await pull()).toMatchObject({ status: 'ok' });
    }
    await used('received = 0, sent = 20000001');
    expect(await pull()).toMatchObject({ status: 'ok' });
    await found('month_received = 0, bytes = 350000000');
    expect(await pull()).toMatchObject(short);
    await used('sent = 19000000');
    expect(await transport.push({ format: 1, seen: 0, changes: [word('a')] }, signal)).toMatchObject({ status: 'ok' });
  });

  it('makes synchronization wait for a day or a month that is used up, and nothing else', async () => {
    const transport = localTransport(local, await newAccount(local));
    for (const values of ['day_received = 1000000000', 'day_received = 0, month_received = 4500000000']) {
      await found(values);
      expect(await transport.pull({ format: 1, after: 0 }, signal)).toEqual({ status: 'wait', reason: 'busy', after: 3_600_000 });
      expect(await transport.push({ format: 1, seen: 0, changes: [word('a')] }, signal)).toMatchObject({ status: 'wait', reason: 'busy' });
    }
    await stale();
    expect(await transport.push({ format: 1, seen: 0, changes: [word('a')] }, signal)).toMatchObject({ status: 'ok' });
  });

  it('is looked at twice a minute at most, and never in the way', async () => {
    const transport = localTransport(local, await newAccount(local));
    await transport.pull({ format: 1, after: 0 }, signal);
    const at = await admin(local, 'select checked_at from vosli.project');
    await transport.pull({ format: 1, after: 0 }, signal);
    expect(await admin(local, 'select checked_at from vosli.project')).toBe(at);
    await stale();
    // Someone else is looking and takes long.
    const looking = admin(local, "begin; select pg_advisory_xact_lock(hashtextextended('vosli watch', 0)); update vosli.project set bytes = bytes; select pg_sleep(1); commit");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const from = performance.now();
    expect(await transport.pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'ok' });
    expect(performance.now() - from).toBeLessThan(500);
    await looking;
  });
});

describe('large requests', () => {
  const large = (id: string) => ({ format: 1 as const, seen: 0, changes: Array.from({ length: 150 }, (_, at): Change => ({ table: 'words', record: { ...makeWord(crypto.randomUUID(), `${id}${at}`, null, 'x'), meanings: ['y'.repeat(1900)] } })) });

  it('work three at a time, and small ones go on beside them', async () => {
    const transport = localTransport(local, await newAccount(local));
    const holding = admin(local, "begin; select pg_advisory_xact_lock(hashtextextended('vosli large ' || n, 0)) from generate_series(1, 3) n; select pg_sleep(1); commit");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await transport.push(large('a'), signal)).toEqual({ status: 'wait', reason: 'busy' });
    // It counts as a request, but it was not taken, so not its bytes.
    expect(await admin(local, `select requests, sent from vosli.usage where user_id = '${transport.userId}'`)).toBe('1|0');
    expect(await transport.push({ format: 1, seen: 0, changes: [word('a')] }, signal)).toMatchObject({ status: 'ok' });
    // The last part of a group writes all of it, so it needs a place too.
    expect(await transport.push({ format: 1, seen: 1, changes: [word('b')], transfer: { id: uuid('t'), part: 0, last: true } }, signal)).toEqual({ status: 'wait', reason: 'busy' });
    await holding;
    expect(await transport.push({ ...large('a'), seen: 1 }, signal)).toMatchObject({ status: 'ok' });
  });
});

describe('unfinished transfers', () => {
  it('have a bound for each account and leave by themselves, whoever comes next', async () => {
    const [a, b] = [localTransport(local, await newAccount(local)), localTransport(local, await newAccount(local))];
    const part = (id: string, at = 0, last = false) => a.push({ format: 1, seen: 0, changes: [word(at ? 'c' : 'a')], transfer: { id: uuid(id), part: at, last } }, signal);
    expect(await part('t')).toMatchObject({ status: 'ok' });
    await admin(local, 'update vosli.transfer_parts set bytes = 36000000');
    expect(await part('v')).toEqual({ status: 'wait', reason: 'busy', after: 600_000 });
    await admin(local, 'update vosli.transfer_parts set bytes = 11000000');
    expect(await part('t', 1, true)).toMatchObject({ status: 'ok', rev: 2 });
    await a.push({ format: 1, seen: 2, changes: [word('b')], transfer: { id: uuid('v'), part: 0, last: false } }, signal);
    await admin(local, "update vosli.transfer_parts set arrived_at = now() - interval '2 hours'");
    await stale();
    await b.pull({ format: 1, after: 0 }, signal);
    expect(await admin(local, 'select count(*) from vosli.transfer_parts')).toBe('0');
  });
});

describe('the administrator', () => {
  it('is called by one bit without a key, and finds the reason inside', async () => {
    const userId = await newAccount(local);
    const transport = localTransport(local, userId);
    await transport.push({ format: 1, seen: 0, changes: [word('a')] }, signal);
    await stale();
    expect([await health(), await alerts()]).toEqual(['ok', []]);
    const REASONS: [string, string, string][] = [
      ['account keeps a lot', 'update vosli.libraries set bytes = bytes + 100000000', 'update vosli.libraries set bytes = bytes - 100000000'],
      ['account is turned away again and again', 'update vosli.usage set turned_away = 100', 'update vosli.usage set turned_away = 0'],
      ['traffic of the month runs short', `insert into vosli.traffic values (${TODAY} - 20, 0, 0, 3500000000)`, 'delete from vosli.traffic'],
      ['traffic of a day runs short', `insert into vosli.traffic values (${TODAY}, 0, 0, 500000000) on conflict (day) do update set received = 500000000`, 'delete from vosli.traffic'],
      ['unfinished transfers pile up', `insert into vosli.transfer_parts values ('${userId}', gen_random_uuid(), 0, '[]', 100000000)`, 'delete from vosli.transfer_parts'],
      ['many new accounts in a day', "insert into auth.users select gen_random_uuid(), 'many', now() from generate_series(1, 200)", "delete from auth.users where email = 'many'"],
    ];
    for (const [reason, make, undo] of REASONS) {
      await admin(local, make);
      await stale();
      expect([await health(), await alerts()]).toEqual(['look', [reason]]);
      await admin(local, undo);
    }
    await stale();
    expect(await health()).toBe('ok');
  });

  it('asks for the bit as often as anyone likes, and nothing more comes of it', async () => {
    const userId = await newAccount(local);
    await localTransport(local, userId).push({ format: 1, seen: 0, changes: [word('a')] }, signal);
    await found('needs_look = false');
    const at = await admin(local, 'select checked_at from vosli.project');
    const ask = (init: RequestInit = {}, query = '') => fetch(`${local.url}/rpc/health${query}`, { method: 'POST', ...init });
    const flood = Promise.all(Array.from({ length: 100 }, () => ask().then((answer) => answer.text())));
    const from = performance.now();
    expect(await localTransport(local, userId).pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'ok' });
    expect(performance.now() - from).toBeLessThan(3000);
    // The same one bit for everyone, and the project was not looked at again for any of them.
    expect(new Set(await flood)).toEqual(new Set(['{"status" : "ok"}']));
    expect(await admin(local, 'select checked_at from vosli.project')).toBe(at);
    // Reading alone finds what was found last and changes nothing, even when it is time to look and something was left behind.
    await admin(local, `insert into vosli.transfer_parts (user_id, transfer, part, changes, bytes, arrived_at) values ('${userId}', gen_random_uuid(), 0, '[]', 1, now() - interval '2 hours')`);
    for (const [is, status] of [[false, 'ok'], [true, 'look']] as const) {
      await found(`needs_look = ${is}`);
      await stale();
      expect(await (await ask({ method: 'GET' })).json()).toEqual({ status });
      expect(await admin(local, 'select checked_at, needs_look, (select count(*) from vosli.transfer_parts) from vosli.project')).toBe(`-infinity|${is ? 't' : 'f'}|1`);
    }
    // The administrator ends a warning whose cause is gone.
    expect(await admin(local, 'select needs_look from vosli.watch()')).toBe('f');
    expect(await admin(local, 'select count(*) from vosli.transfer_parts')).toBe('0');
    // It takes no arguments, and is no way in to anything else.
    expect((await ask({ body: `{"account":"${userId}"}`, headers: { 'content-type': 'application/json' } })).status).toBe(404);
    expect((await ask({ method: 'GET' }, `?account=${userId}`)).status).toBe(404);
    expect((await ask({ headers: { authorization: `Bearer ${tokenOf(userId)}` } })).status).toBe(403);
    await expect(admin(local, 'begin; set local role anon; select vosli.watch()')).rejects.toThrow('permission denied');
  });

  it('sees who is turned away, once a limit holds', async () => {
    const transport = localTransport(local, await newAccount(local));
    await transport.pull({ format: 1, after: 0 }, signal);
    await admin(local, 'update vosli.usage set requests = 300');
    for (let at = 0; at < 3; at++) expect(await transport.pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'wait', reason: 'usage' });
    expect(await admin(local, 'select turned_away, day_requests from vosli.usage')).toBe('3|4');
  });
});
