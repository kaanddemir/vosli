import 'fake-indexeddb/auto';
import { afterEach, describe, expect, inject, it } from 'vitest';
import type { Change } from '../../src/data/sync/transport';
import { makeWord, T0 } from '../support/fixtures';
import { uuid } from '../support/ids';
import { localTransport } from './http';
import { admin, newAccount } from './local';

/** What one account may keep, and the two plans. The limit is made small, so that a few words reach it. */
const local = inject('backend');
const signal = new AbortController().signal;
const FULL = { status: 'wait', reason: 'storage', after: 3_600_000 };
const settings = (values: Record<string, unknown>, plan = 'free') => admin(local, `update vosli.project set plan = '${plan}', settings = '${JSON.stringify(values)}', checked_at = '-infinity' where is_only`, 'postgres');
const word = (id: string, meaning = 'x'): Change => ({ table: 'words', record: { ...makeWord(id, id, null, 'x'), meanings: [meaning] } });
const long = (id = crypto.randomUUID() as string) => word(id, 'y'.repeat(1900));
const remove = (table: Change['table'], key: string): Change => ({ table, key, deleted: true });
const card = (wordId: string): Change => ({ table: 'cards', record: { wordId, track: 'to_word', schedulerVersion: 'vosli-v1', fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: 1, lastReviewAt: null, lastReviewDay: null } } });
const log = (wordId: string, id = crypto.randomUUID() as string): Change => ({ table: 'reviewLogs', record: { id, mode: 'reset', wordId, track: 'to_word', at: T0 } });
/** What is kept beside each library is what reading all of it gives. */
const drift = () => admin(local, 'select count(*) from vosli.libraries l join vosli.measure_accounts() m using (user_id) where l.bytes <> m.bytes');
const bytesOf = async (userId: string) => Number(await admin(local, `select vosli.bytes_of('${userId}')`));

async function account() {
  const userId = await newAccount(local);
  const transport = localTransport(local, userId);
  let seen = 0;
  return {
    userId,
    transport,
    pull: () => transport.pull({ format: 1, after: 0 }, signal),
    push: async (changes: Change[], transfer?: { id: string; part: number; last: boolean }) => {
      const answer = await transport.push({ format: 1, seen, changes, ...(transfer ? { transfer } : {}) }, signal);
      if (answer.status === 'ok') seen = answer.rev;
      return answer;
    },
  };
}

afterEach(async () => {
  expect(await drift()).toBe('0');
  await settings({});
  await admin(local, "delete from auth.users; delete from vosli.gone_usage; delete from vosli.traffic; update vosli.project set checked_at = '-infinity', bytes = 0, day_received = 0, month_received = 0, needs_look = false");
});

describe('an account that is full', () => {
  it('grows no further, and still gives, changes, shrinks and goes on once there is room', async () => {
    const { userId, push, pull } = await account();
    const [a, b, c] = [uuid('a'), uuid('b'), uuid('c')];
    expect(await push([long(a), long(b), card(a), log(a)])).toMatchObject({ status: 'ok' });
    await settings({ account_full_bytes: (await bytesOf(userId)) + 1000 });
    const before = await bytesOf(userId);
    expect(await push([long(c)])).toEqual(FULL);
    // Whole or not at all, also beside a deletion that would not make enough room.
    expect(await push([remove('cards', `${a}/to_word`), long(c)])).toEqual(FULL);
    expect(await bytesOf(userId)).toBe(before);
    expect(await pull()).toMatchObject({ status: 'ok', rev: 4 });
    // What fits still fits. A record that changes without growing is let in, and one that shrinks.
    expect(await push([word(c)])).toMatchObject({ status: 'ok' });
    expect(await push([word(a, 'z'.repeat(1900))])).toMatchObject({ status: 'ok' });
    expect(await push([word(a, 'z'.repeat(1000))])).toMatchObject({ status: 'ok' });
    expect(await push([remove('words', b), long()])).toMatchObject({ status: 'ok' });
    expect(await push([long()])).toEqual(FULL);
    expect(await push([remove('words', a)])).toMatchObject({ status: 'ok' });
    expect(await push([word(uuid('d'), 'y'.repeat(900))])).toMatchObject({ status: 'ok' });
  });

  it('stays usable when the limit is lowered below what it holds', async () => {
    const { userId, push, pull } = await account();
    const [a, b] = [uuid('a'), uuid('b')];
    const list: Change = { table: 'collections', record: { id: uuid('l'), language: 'de', kind: 'custom', name: 'Liste', position: 0, sourceId: null, createdAt: 1 } };
    await push([long(a), long(b), list, { table: 'collectionMembers', record: { collectionId: uuid('l'), wordId: a, addedAt: 1 } }, log(a, uuid('r'))]);
    await settings({ account_full_bytes: 100 });
    const held = await bytesOf(userId);
    expect(await pull()).toMatchObject({ status: 'ok', rows: { length: 5 } });
    expect(await push([word(uuid('c'))])).toEqual(FULL);
    // The note a deletion leaves is larger than a small record, and is no reason to refuse it.
    expect(await push([remove('collectionMembers', `${uuid('l')}/${a}`)])).toMatchObject({ status: 'ok' });
    expect(await push([remove('reviewLogs', uuid('r'))])).toMatchObject({ status: 'ok' });
    expect(await bytesOf(userId)).toBeGreaterThan(held);
    // Notes of what never was would fill it without end.
    expect(await push([remove('words', uuid('never'))])).toEqual(FULL);
    expect(await push([word(b, 'short')])).toMatchObject({ status: 'ok' });
    expect(await push([remove('words', a)])).toMatchObject({ status: 'ok' });
    expect(await bytesOf(userId)).toBeLessThan(held);
    // A higher limit is enough, without anything else.
    await settings({});
    expect(await push([word(uuid('c'))])).toMatchObject({ status: 'ok' });
    await admin(local, `select vosli.remove_account('${userId}')`);
  });

  it('is full to the byte, however many devices send at once', { timeout: 60_000 }, async () => {
    const { userId, transport } = await account();
    const most = 40_000;
    await settings({ account_full_bytes: most, requests: 100_000 });
    const answers = new Set<string>();
    await Promise.all(Array.from({ length: 6 }, async (_, device) => {
      for (let tries = 0; tries < 400; tries++) {
        // As the app does, whoever was turned away does not come back at once.
        await new Promise((resolve) => setTimeout(resolve, 10 + 7 * device));
        const pulled = await transport.pull({ format: 1, after: 0 }, signal);
        if (pulled.status !== 'ok') continue;
        const answer = await transport.push({ format: 1, seen: pulled.rev, changes: [long(), long()] }, signal);
        answers.add('reason' in answer ? answer.reason : answer.status);
        if ('reason' in answer && answer.reason === 'storage') return;
      }
    }));
    expect([...answers]).toEqual(expect.arrayContaining(['ok', 'stale', 'storage']));
    expect(await bytesOf(userId)).toBeLessThanOrEqual(most);
    expect(await bytesOf(userId)).toBeGreaterThan(most - 10_000);
  });

  it('takes no large upload, alone or in parts, and leaves nothing of it', async () => {
    const { userId, push } = await account();
    await push([word(uuid('a'))]);
    await settings({ account_full_bytes: 300_000 });
    const before = await bytesOf(userId);
    expect(await push(Array.from({ length: 200 }, () => long()))).toEqual(FULL);
    const id = uuid('t');
    for (const part of [0, 1]) expect(await push(Array.from({ length: 100 }, () => long()), { id, part, last: false })).toMatchObject({ status: 'ok' });
    expect(await push([long()], { id, part: 2, last: true })).toEqual(FULL);
    expect(await bytesOf(userId)).toBe(before);
    expect(await admin(local, `select count(*) from vosli.words where user_id = '${userId}'`)).toBe('1');
    await settings({ account_full_bytes: 100 });
    expect(await push([long()], { id: uuid('v'), part: 0, last: false })).toEqual(FULL);
  });

  it('is nobody else’s limit, and the project keeps its own', async () => {
    const [a, b] = [await account(), await account()];
    await a.push([long(), long()]);
    await settings({ account_full_bytes: 4000 });
    expect(await a.push([long()])).toEqual(FULL);
    expect(await b.push([word(uuid('b'))])).toMatchObject({ status: 'ok' });
    await admin(local, "update vosli.project set checked_at = now() + interval '1 minute', bytes = 450000000");
    expect(await b.push([word(uuid('c'))])).toMatchObject({ status: 'wait', reason: 'full' });
  });

  it('holds for whatever writes through vosli.write', async () => {
    const { userId, push } = await account();
    await push([word(uuid('a'))]);
    await settings({ account_full_bytes: 100 });
    const write = (changes: Change[]) => admin(local, `begin; select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${userId}"}', true) is null; set local role vosli_sync; select vosli.write('${userId}', '${JSON.stringify(changes)}', 1); commit`);
    await expect(write([word(uuid('b'))])).rejects.toThrow('account_full');
    expect(await write([remove('words', uuid('a'))])).toContain('2');
  });
});

describe('what an account keeps', () => {
  it('is counted with every way a record comes and goes', { timeout: 60_000 }, async () => {
    const { userId, push } = await account();
    const words = Array.from({ length: 2000 }, () => crypto.randomUUID() as string);
    const empty = await bytesOf(userId).catch(() => 0);
    expect(empty).toBe(0);
    await push([
      { table: 'sources', record: { id: uuid('s'), language: 'de', fileName: 'ğ.pdf', fileHash: 'a'.repeat(64), importedAt: 1 } },
      { table: 'collections', record: { id: uuid('l'), language: 'de', kind: 'pdf', name: 'Größe', position: 0, sourceId: uuid('s'), createdAt: 1 } },
      ...words.flatMap((id): Change[] => [word(id), card(id), log(id)]),
      ...words.slice(0, 50).flatMap((id, at): Change[] => [{ table: 'collectionMembers', record: { collectionId: uuid('l'), wordId: id, addedAt: 1 } }, { table: 'importRows', record: { sourceId: uuid('s'), page: 1, rowIndex: at, wordId: id, extracted: { term: 'ü', article: '', meaning: 'ş' } } }]),
      { table: 'meta', record: { key: 'dailyGoal', value: 20 } },
    ]);
    expect(await drift()).toBe('0');
    const whole = await bytesOf(userId);
    expect(whole).toBeGreaterThan(2000 * 1000);
    // Refused, so nothing of it counts.
    expect(await push([long(), { table: 'cards', record: { ...(card(uuid('no')) as { record: object }).record } } as Change])).toMatchObject({ status: 'refused' });
    expect(await bytesOf(userId)).toBe(whole);
    // What hangs on a word, a list or a file goes with it, one statement for each.
    const from = performance.now();
    expect(await push([remove('sources', uuid('s')), remove('collections', uuid('l')), ...words.slice(0, 1900).map((id) => remove('words', id))])).toMatchObject({ status: 'ok' });
    expect(performance.now() - from).toBeLessThan(5000);
    expect(await drift()).toBe('0');
    expect(await bytesOf(userId)).toBeLessThan(whole / 2);
    // Also by hand, past the functions.
    await admin(local, `delete from vosli.words where user_id = '${userId}' and id = '${words[1950]}'; update vosli.words set meanings = '{abc}' where user_id = '${userId}'`);
    expect(await drift()).toBe('0');
  });

  it('is no reason for an account not to go, whoever deletes it', async () => {
    const { userId, push } = await account();
    const id = uuid('a');
    await push([word(id), card(id), log(id)]);
    await admin(local, 'create role dashboard; grant usage on schema auth to dashboard; grant select, delete on auth.users to dashboard');
    await admin(local, `set role dashboard; delete from auth.users where id = '${userId}'`);
    await admin(local, 'drop owned by dashboard; drop role dashboard');
    expect(await admin(local, 'select count(*) from vosli.words')).toBe('0');
  });

  it('can be fetched in one day, also while the project runs short', async () => {
    const { userId, push } = await account();
    const id = uuid('a');
    // Answers take the most on the wire for what they are here.
    await push([word(id), ...Array.from({ length: 1500 }, (_, at): Change => ({ table: 'reviewLogs', record: { id: crypto.randomUUID(), mode: 'scheduled', wordId: id, track: 'to_meaning', at: T0 + at, day: Math.floor(T0 / 86_400_000), result: 'unknown_accepted', grade: 'again', hinted: true, retry: true, wasNew: true, schedulerVersion: 'vosli-v1/FSRS-6/ts-fsrs@6.0.0' } }))]);
    const wire = Number(await admin(local, `select octet_length(vosli.read_page('${userId}', 0))`));
    const ratio = wire / (await bytesOf(userId));
    for (const plan of ['free', 'pro']) {
      await settings({}, plan);
      const [keeps, gets, tight] = (await admin(local, 'select p.account_full_bytes, l.received, l.tight_received from vosli.plan() p, vosli.limits() l')).split('|').map(Number) as [number, number, number];
      expect(keeps * ratio).toBeLessThan(Math.min(gets, tight));
    }
  });
});

describe('the plan', () => {
  const of = async () => (await admin(local, 'select row_to_json(p)::jsonb || row_to_json(l)::jsonb from vosli.plan() p, vosli.limits() l')).trim();
  const FREE = { database_bytes: 5e8, database_warn_bytes: 3.5e8, database_full_bytes: 4.5e8, account_warn_bytes: 1e8, account_full_bytes: 1.5e8, month_bytes: 5e9, month_warn_bytes: 3.5e9, month_full_bytes: 4.5e9, day_warn_bytes: 5e8, day_full_bytes: 1e9, answer_overhead: 1000, large_bytes: 200_000, large_at_once: 3, pending_bytes: 3.6e7, pending_minutes: 60, pending_warn_bytes: 1e8, turned_away_warn: 100, new_accounts_warn: 200, requests: 300, sent: 3e8, received: 5e8, wait_ms: 2000, request_bytes: 4e6, setting_bytes: 1e6, transfer_bytes: 1.2e7, page_records: 2000, page_bytes: 4e6, tight_sent: 2e7, tight_received: 2e8 };
  const PRO = { ...FREE, database_bytes: 8e9, database_warn_bytes: 5.6e9, database_full_bytes: 6.4e9, account_warn_bytes: 4e8, account_full_bytes: 5e8, month_bytes: 2.5e11, month_warn_bytes: 1.75e11, month_full_bytes: 2.25e11, day_warn_bytes: 1e10, day_full_bytes: 2e10, pending_warn_bytes: 5e8, received: 1e9, tight_received: 6.5e8 };

  it('is one word, and one value may differ from it', async () => {
    expect(JSON.parse(await of())).toEqual(FREE);
    await settings({}, 'pro');
    expect(JSON.parse(await of())).toEqual(PRO);
    await settings({ account_full_bytes: 2e8, sent: 1e8 }, 'pro');
    expect(JSON.parse(await of())).toEqual({ ...PRO, account_full_bytes: 2e8, sent: 1e8 });
  });

  it('refuses what is no setting, before any request could read it', async () => {
    for (const wrong of [{ account_ful_bytes: 5 }, { sent: 0 }, { sent: -1 }, { sent: 1.5 }, { sent: '5' }, { sent: null }, { large_at_once: 3_000_000_000 }, { request_bytes: 5 }, []]) await expect(settings(wrong as Record<string, unknown>), JSON.stringify(wrong)).rejects.toThrow('violates check constraint');
    await expect(settings({}, 'team')).rejects.toThrow('violates check constraint');
  });

  it('is changed by the administrator alone', async () => {
    const { userId, pull } = await account();
    await pull();
    for (const role of ['vosli_sync', 'authenticated', 'anon']) await expect(admin(local, `begin; select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${userId}"}', true); set local role ${role}; update vosli.project set plan = 'pro' where is_only`)).rejects.toThrow('permission denied');
  });

  it('moves every guard at once', async () => {
    const { push, pull } = await account();
    await push([word(uuid('a'))]);
    const found = (values: string) => admin(local, `update vosli.project set checked_at = now() + interval '1 minute', ${values}`);
    const busy = 'bytes = 450000000, day_received = 1000000000, month_received = 4500000000';
    await found(busy);
    expect(await pull()).toMatchObject({ status: 'wait', reason: 'busy' });
    await settings({}, 'pro');
    await found(busy);
    expect(await push([word(uuid('b'))])).toMatchObject({ status: 'ok' });
    await found('bytes = 6400000000');
    expect(await push([word(uuid('c'))])).toMatchObject({ status: 'wait', reason: 'full' });
    await found('bytes = 0, day_received = 20000000000');
    expect(await pull()).toMatchObject({ status: 'wait', reason: 'busy' });
    await admin(local, 'update vosli.libraries set bytes = 399000000');
    expect(await admin(local, 'select count(*) from vosli.alerts()', 'postgres')).toBe('0');
    await settings({});
    expect(await admin(local, 'select about from vosli.alerts()', 'postgres')).toBe('account keeps a lot');
    await admin(local, 'update vosli.libraries l set bytes = m.bytes from vosli.measure_accounts() m where m.user_id = l.user_id');
  });
});
