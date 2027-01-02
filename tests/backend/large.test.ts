import { expect, inject, it } from 'vitest';
import { SCHEDULER_VERSION } from '../../src/core/scheduling/fsrs';
import { studyDayOf } from '../../src/core/studyDay';
import type { Change } from '../../src/data/sync/transport';
import { makeWord, T0 } from '../support/fixtures';
import { localTransport } from './http';
import { admin, newAccount } from './local';

const local = inject('backend');
const signal = new AbortController().signal;

/** 10,000 words and 150,000 answers: years of study. BACKEND_TIMES=1 prints what it took. */
it('takes and gives a large library well within the time of a request', { timeout: 240_000 }, async () => {
  // The worst the statistics can say: a database of many accounts with a single record each.
  await admin(local, `
    insert into auth.users select gen_random_uuid(), 'x', now() from generate_series(1, 300);
    insert into vosli.libraries (user_id) select id from auth.users where email = 'x';
    insert into vosli.words (user_id, id, rev, language, identity_key, term, pos, meanings, created_at, updated_at) select id, gen_random_uuid(), 1, 'de', 'a|', 'a', 'other', '{}', 0, 0 from auth.users where email = 'x';
    insert into vosli.cards (user_id, word_id, track, rev, language, stability, difficulty, state, learning_step, due_at, scheduler_version) select user_id, id, 'to_word', 2, 'de', 0, 0, 0, 0, 0, 'x' from vosli.words where identity_key = 'a|';
    insert into vosli.review_logs (user_id, id, word_id, rev, at, language, mode, track) select user_id, id, id, 3, 0, 'de', 'reset', 'to_word' from vosli.words where identity_key = 'a|';
    analyze`);
  const userId = await newAccount(local);
  const transport = localTransport(local, userId);
  const words = Array.from({ length: 10_000 }, (_, at) => makeWord(crypto.randomUUID(), `Wort${at}`, 'das', 'bir anlam'));
  const changes: Change[] = [
    ...words.map((record): Change => ({ table: 'words', record })),
    ...words.map(({ id }): Change => ({ table: 'cards', record: { wordId: id, track: 'to_meaning', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 12.3456789, difficulty: 5.4321, state: 2, learningStep: 0, dueAt: T0 + 1, lastReviewAt: T0, lastReviewDay: studyDayOf(T0) } } })),
    ...Array.from({ length: 150_000 }, (_, at): Change => ({ table: 'reviewLogs', record: { id: crypto.randomUUID(), mode: 'scheduled', wordId: words[at % 10_000]!.id, track: 'to_meaning', at: T0 + at, day: studyDayOf(T0), result: 'correct', grade: 'good', schedulerVersion: SCHEDULER_VERSION } })),
  ];
  const requests: Change[][] = [];
  let bytes = Infinity;
  for (const change of changes) {
    const size = JSON.stringify(change).length + 1;
    if (bytes + size > 3_900_000) (requests.push([]), (bytes = 0));
    requests.at(-1)!.push(change);
    bytes += size;
  }
  const time = async <T>(work: () => Promise<T>) => {
    const from = performance.now();
    return { result: await work(), ms: Math.round(performance.now() - from) };
  };
  let seen = 0;
  const up: number[] = [];
  for (const part of requests) {
    const { result, ms } = await time(() => transport.push({ format: 1, seen, changes: part }, signal));
    if (result.status !== 'ok') throw new Error(JSON.stringify(result));
    seen = result.rev;
    up.push(ms);
  }
  const down: number[] = [];
  let count = 0;
  for (let after = 0; ; ) {
    const { result, ms } = await time(() => transport.pull({ format: 1, after }, signal));
    if (result.status !== 'ok') throw new Error(JSON.stringify(result));
    down.push(ms);
    count += result.rows.length;
    if (!result.more) break;
    after = result.rows.at(-1)!.rev;
  }
  expect(count).toBe(changes.length);
  const small = await time(() => transport.push({ format: 1, seen, changes: [{ table: 'words', record: { ...words[0]!, plural: 'x' } }] }, signal));
  const idle = await time(() => transport.pull({ format: 1, after: seen + 1 }, signal));
  const usage = await admin(local, `select requests || ' requests, ' || sent || ' up, ' || received || ' down' from vosli.usage where user_id = '${userId}'`);
  const size = await admin(local, "select sum(pg_total_relation_size(oid)) from pg_class where relnamespace = 'vosli'::regnamespace and relkind = 'r'");
  // What the administrator is told of an account is what it takes, indexes too.
  const told = Number(await admin(local, `select bytes from vosli.large_accounts(0) where user_id = '${userId}'`, 'postgres'));
  expect(told / Number(size)).toBeGreaterThan(0.75);
  expect(told / Number(size)).toBeLessThan(1.25);
  const removal = await time(() => admin(local, `delete from auth.users where id = '${userId}'`));
  if (process.env.BACKEND_TIMES) console.log(JSON.stringify({ up, slowestDown: Math.max(...down), pages: down.length, small: small.ms, idle: idle.ms, usage, size, removal: removal.ms }));
  expect(await admin(local, `select count(*) from vosli.review_logs where user_id = '${userId}'`)).toBe('0');
  // A request may take 25 seconds, on a server much slower than this computer.
  expect(Math.max(...up, ...down)).toBeLessThan(8_000);
});

it('does so on connections that remember next to empty tables', { timeout: 120_000 }, async () => {
  await admin(local, 'delete from auth.users; vacuum analyze');
  // Small requests of ten accounts at once, until every connection has settled on how it finds a record.
  await Promise.all(Array.from({ length: 10 }, async () => {
    const transport = localTransport(local, await newAccount(local));
    for (let seen = 0; seen < 36; seen += 3) {
      const word = makeWord(crypto.randomUUID(), `Wort${seen}`, null, 'x');
      const answer = await transport.push({ format: 1, seen, changes: [{ table: 'words', record: word }, { table: 'cards', record: { wordId: word.id, track: 'to_word', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: T0, lastReviewAt: null, lastReviewDay: null } } }, { table: 'reviewLogs', record: { id: crypto.randomUUID(), mode: 'reset', wordId: word.id, track: 'to_word', at: T0 } }] }, signal);
      expect(answer.status).toBe('ok');
    }
  }));
  const transport = localTransport(local, await newAccount(local));
  const words = Array.from({ length: 6000 }, (_, at) => makeWord(crypto.randomUUID(), `Wort${at}`, null, 'x'));
  const from = performance.now();
  const answer = await transport.push({ format: 1, seen: 0, changes: [...words.map((record): Change => ({ table: 'words', record })), ...words.map(({ id }): Change => ({ table: 'reviewLogs', record: { id: crypto.randomUUID(), mode: 'reset', wordId: id, track: 'to_word', at: T0 } }))] }, signal);
  const ms = Math.round(performance.now() - from);
  if (process.env.BACKEND_TIMES) console.log(`after small ones: ${ms} ms`);
  expect(answer.status).toBe('ok');
  expect(ms).toBeLessThan(2000);
});

/** What the database took for small once led to reading all words of an account for every record it sent. */
it.each([
  ['small libraries alone', 300, 1, 0, false],
  ['one large library and a new one', 1, 2000, 0, false],
  ['large and small ones, of which the largest writes', 300, 1, 10_000, false],
  ['a few large ones and a new one', 4, 5000, 0, false],
  ['small ones where large ones have gone', 4, 5000, 0, true],
])('finds each record by its key, whoever else is there: %s', { timeout: 60_000 }, async (_, others, words, own, isHollow) => {
  const account = '00000000-0000-4000-8000-000000000001';
  const fill = (who: string, count: number) => `insert into vosli.words (user_id, id, rev, language, identity_key, term, pos, meanings, created_at, updated_at)
    select l.user_id, gen_random_uuid(), n, 'de', 'w' || n || '|', 'w' || n, 'other', '{}', 0, 0 from vosli.libraries l, generate_series(1, ${count}) n where l.user_id ${who} '${account}';`;
  await admin(local, `delete from auth.users;
    insert into auth.users values ('${account}', 'x', now()); insert into auth.users select gen_random_uuid(), 'x', now() from generate_series(1, ${others});
    insert into vosli.libraries (user_id) select id from auth.users;
    ${fill('=', own)} ${fill('<>', words)}
    insert into vosli.cards (user_id, word_id, track, rev, language, stability, difficulty, state, learning_step, due_at, scheduler_version) select user_id, id, 'to_word', rev, language, 0, 0, 0, 0, 0, 'x' from vosli.words;
    insert into vosli.review_logs (user_id, id, word_id, rev, at, language, mode, track) select user_id, id, id, rev, 0, language, 'reset', 'to_word' from vosli.words`);
  // Written anew and not yet looked over: a scan of the index alone is then no cheaper, and nothing else keeps to the key.
  await admin(local, 'vacuum full');
  if (isHollow) {
    await admin(local, `insert into auth.users select gen_random_uuid(), 'small', now() from generate_series(1, 50); insert into vosli.libraries (user_id) select id from auth.users where email = 'small';
      insert into vosli.words (user_id, id, rev, language, identity_key, term, pos, meanings, created_at, updated_at) select id, gen_random_uuid(), 1, 'de', 'w|', 'w', 'other', '{}', 0, 0 from auth.users where email = 'small';
      delete from auth.users where email = 'x' and id <> '${account}'`);
    await admin(local, 'vacuum');
  }
  await admin(local, 'analyze');
  const added = Array.from({ length: 4000 }, (_, at) => makeWord(crypto.randomUUID(), `Neu${at}`, null, 'x'));
  const requests: Change[][] = [
    added.slice(0, 3000).map((record): Change => ({ table: 'words', record })),
    [
      ...added.slice(3000).map((record): Change => ({ table: 'words', record })),
      ...added.slice(0, 1000).map(({ id }): Change => ({ table: 'cards', record: { wordId: id, track: 'to_word', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: T0, lastReviewAt: null, lastReviewDay: null } } })),
      ...added.slice(0, 1000).map(({ id }): Change => ({ table: 'reviewLogs', record: { id: crypto.randomUUID(), mode: 'reset', wordId: id, track: 'to_word', at: T0 } })),
    ],
    added.slice(0, 1000).map(({ id }): Change => ({ table: 'words', key: id, deleted: true })),
  ];
  const read = async () => Number(await admin(local, "select sum(idx_tup_read) from pg_stat_user_indexes where schemaname = 'vosli'"));
  const before = await read();
  let seen = 0;
  for (const changes of requests) {
    // In a connection of its own, which reports what it read when it ends.
    const answer = await admin(local, `select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${account}"}', false); set role authenticated; select public.push(convert_to($vosli$${JSON.stringify({ format: 1, seen, changes })}$vosli$, 'UTF8'))`);
    expect(answer).toContain('"ok"');
    seen += changes.length;
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  const perRecord = ((await read()) - before) / seen;
  if (process.env.BACKEND_TIMES) console.log(`${perRecord} read for each record`);
  expect(perRecord).toBeLessThan(40);
});
