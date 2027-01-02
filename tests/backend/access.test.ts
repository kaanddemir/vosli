import { describe, expect, inject, it } from 'vitest';
import type { PushAnswer } from '../../src/data/sync/transport';
import { makeWord, T0 } from '../support/fixtures';
import { uuid } from '../support/ids';
import { call, dumpOf, localTransport } from './http';
import { admin, newAccount, tokenOf } from './local';

const local = inject('backend');
const signal = new AbortController().signal;
const PULL = '{"format":1,"after":0}';
const session = (token: string) => ({ url: local.url, token });
const word = makeWord(uuid('a'), 'Tag', null, 'gün');
/** One statement in the session of an account, as the given role. */
const as = (role: string, userId: string, sql: string) => admin(local, `begin; select set_config('request.jwt.claims', '${JSON.stringify({ role: 'authenticated', sub: userId })}', true) is null; set local role ${role}; ${sql}; commit;`).then((text) => text.replace(/^f\n?/, ''));

describe('who gets in', () => {
  it('is a session of a confirmed account, and nobody else', async () => {
    const userId = await newAccount(local);
    expect((await call(session(tokenOf(userId)), 'pull', PULL)).status).toBe(200);
    const statuses = async (token: string) => [(await call(session(token), 'pull', PULL)).status, (await call(session(token), 'push', '{}')).status];
    expect(await statuses(tokenOf(userId, { client_id: 'another-client' }))).toEqual([403, 403]);
    expect(await statuses(tokenOf(userId, { is_anonymous: true }))).toEqual([403, 403]);
    expect(await statuses(tokenOf(userId, { role: 'service_role' }))).toEqual([403, 403]);
    expect(await statuses(tokenOf(userId, { role: 'anon' }))).toEqual([401, 401]);
    expect(await statuses(tokenOf(userId, { exp: 1 }))).toEqual([401, 401]);
    expect(await statuses(`${tokenOf(userId).slice(0, -4)}AAAA`)).toEqual([401, 401]);
    const nobody = await fetch(`${local.url}/rpc/pull`, { method: 'POST', body: PULL, headers: { 'content-type': 'application/octet-stream' } });
    expect(nobody.status).toBe(401);
    const unconfirmed = await newAccount(local, false);
    expect(await statuses(tokenOf(unconfirmed))).toEqual([404, 404]);
    expect(await statuses(tokenOf(crypto.randomUUID()))).toEqual([404, 404]);
    expect(await admin(local, `select count(*) from vosli.libraries where user_id = '${unconfirmed}'`)).toBe('0');
  });

  it('finds nothing but the four calls', async () => {
    const userId = await newAccount(local);
    const headers = { authorization: `Bearer ${tokenOf(userId)}` };
    for (const table of ['words', 'libraries', 'review_logs', 'usage', 'vosli.words']) {
      for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) expect((await fetch(`${local.url}/${table}`, { method, headers: { ...headers, 'content-type': 'application/json' }, ...(method === 'POST' || method === 'PATCH' ? { body: '{}' } : {}) })).status, `${method} ${table}`).toBe(404);
      expect((await fetch(`${local.url}/${table}`, { headers: { ...headers, 'accept-profile': 'vosli' } })).status).toBe(406);
    }
    for (const name of ['write', 'read_page', 'enter', 'open_library', 'remove_account', 'large_accounts', 'limits', 'watch', 'alerts', 'plan', 'days', 'only_takes_away', 'signed_in_at', 'write_changes', 'bytes_of', 'measure_accounts', 'capacity', 'count_words']) {
      expect((await call(session(tokenOf(userId)), name, '{}')).status).toBe(404);
      expect((await call(session(tokenOf(userId)), name, '{}', { headers: { 'content-profile': 'vosli' } })).status).toBe(406);
    }
    // Neither as a GET, which could not be counted, nor in another form.
    expect((await fetch(`${local.url}/rpc/pull`, { headers })).status).toBeGreaterThanOrEqual(400);
    expect((await call(session(tokenOf(userId)), 'pull', PULL, { headers: { 'content-type': 'application/json' } })).status).toBe(404);
    expect(await admin(local, `select count(*) from vosli.libraries where user_id = '${userId}'`)).toBe('0');
    const described = (await (await fetch(local.url, { headers })).json()) as { paths: object };
    expect(Object.keys(described.paths).sort()).toEqual(['/', '/rpc/account_words', '/rpc/delete_account', '/rpc/pull', '/rpc/push']);
  });

  it('leaves nothing open in the database, whatever a new project grants by default', async () => {
    const rows = async (sql: string) => (await admin(local, sql)).split('\n').filter(Boolean);
    const ROLES = "('anon', 'authenticated', 'service_role')";
    expect(await rows(`select r.rolname, c.relname from pg_class c, pg_roles r where c.relnamespace = 'vosli'::regnamespace and c.relkind in ('r', 'v', 'S') and r.rolname in ${ROLES} and has_table_privilege(r.oid, c.oid, 'select, insert, update, delete, truncate, references, trigger')`)).toEqual([]);
    expect(await rows(`select r.rolname from pg_roles r where r.rolname in ${ROLES} and has_schema_privilege(r.oid, 'vosli', 'usage')`)).toEqual([]);
    expect(await rows(`select r.rolname, p.proname from pg_proc p, pg_roles r where p.pronamespace in ('vosli'::regnamespace, 'public'::regnamespace) and r.rolname in ${ROLES} and has_function_privilege(r.oid, p.oid, 'execute') order by 2`)).toEqual(['authenticated|account_words', 'authenticated|delete_account', 'anon|health', 'authenticated|pull', 'authenticated|push']);
    expect(await rows(`select relname from pg_class where relnamespace = 'vosli'::regnamespace and relkind = 'r' and not relrowsecurity`)).toEqual([]);
    expect(await rows(`select c.relname from pg_class c where c.relnamespace = 'vosli'::regnamespace and c.relkind = 'r' and not exists (select from pg_policy p where p.polrelid = c.oid and p.polqual is not null and p.polwithcheck is not null)`)).toEqual([]);
    expect(await rows(`select relname from pg_class where relnamespace = 'vosli'::regnamespace and relkind = 'r' order by 1`)).toEqual(['cards', 'collection_members', 'collections', 'deletions', 'gone_usage', 'import_rows', 'libraries', 'project', 'review_logs', 'sources', 'traffic', 'transfer_parts', 'usage', 'words']);
    // Every function looks things up in the system first and among temporary objects last.
    expect(await rows(`select proname from pg_proc where pronamespace in ('vosli'::regnamespace, 'public'::regnamespace) and not coalesce('search_path=pg_catalog, pg_temp' = any (proconfig), false)`)).toEqual([]);
    expect(await rows(`select proname, pg_get_userbyid(proowner) from pg_proc where prosecdef and pronamespace in ('vosli'::regnamespace, 'public'::regnamespace) order by 1`)).toEqual(['account_words|vosli_sync', ...['cards', 'collection_members', 'collections', 'deletions', 'import_rows', 'review_logs', 'sources', 'words'].map((table) => `count_${table}|postgres`), 'delete_account|vosli_sync', 'health|postgres', 'limits|postgres', 'open_library|postgres', 'plan|postgres', 'pull|vosli_sync', 'push|vosli_sync', 'remove_account|postgres', 'watch|postgres']);
    expect(await rows(`select rolsuper, rolbypassrls, rolcanlogin, rolcreaterole from pg_roles where rolname = 'vosli_sync'`)).toEqual(['f|f|f|f']);
    expect(await rows(`select has_schema_privilege('vosli_sync', 'public', 'create'), has_schema_privilege('vosli_sync', 'vosli', 'create'), has_table_privilege('vosli_sync', 'auth.users', 'select')`)).toEqual(['f|f|f']);
    // Nobody can become the owner of the functions except the administrator.
    expect(await rows(`select r.rolname from pg_roles r where r.rolname <> 'vosli_sync' and not r.rolsuper and pg_has_role(r.oid, 'vosli_sync', 'set')`)).toEqual(['postgres']);
  });
});

describe('two accounts', () => {
  it('hold the same ids side by side and never see each other', async () => {
    const [a, b] = [await newAccount(local), await newAccount(local)];
    const [ours, theirs] = [localTransport(local, a), localTransport(local, b)];
    expect(await ours.push({ format: 1, seen: 0, changes: [{ table: 'words', record: word }] }, signal)).toMatchObject({ status: 'ok', rev: 1 });
    expect(await theirs.pull({ format: 1, after: 0 }, signal)).toMatchObject({ rows: [], rev: 0 });
    // A link into the other account is a broken one.
    const log = { id: uuid('l'), mode: 'reset' as const, wordId: word.id, track: 'to_word' as const, at: T0 };
    expect(await theirs.push({ format: 1, seen: 0, changes: [{ table: 'reviewLogs', record: log }] }, signal)).toEqual({ status: 'refused', code: 'broken_link', record: { table: 'reviewLogs', key: log.id } });
    expect(await theirs.push({ format: 1, seen: 0, changes: [{ table: 'words', record: { ...word, plural: 'Tage' } }] }, signal)).toMatchObject({ status: 'ok' });
    expect(await theirs.push({ format: 1, seen: 1, changes: [{ table: 'words', key: word.id, deleted: true }] }, signal)).toMatchObject({ status: 'ok' });
    expect([...(await dumpOf(local, a)).values()]).toEqual([word]);
    // The account comes from the session: named in a request, it is refused.
    const named = (await (await call(session(tokenOf(b)), 'push', JSON.stringify({ format: 1, seen: 2, user_id: a, changes: [{ table: 'words', record: word }] }))).json()) as PushAnswer;
    expect(named).toEqual({ status: 'refused', code: 'invalid' });
  });

  it('are kept apart by the policies too, if a function were ever wrong', async () => {
    const [a, b] = [await newAccount(local), await newAccount(local)];
    await localTransport(local, a).push({ format: 1, seen: 0, changes: [{ table: 'words', record: word }] }, signal);
    await localTransport(local, b).pull({ format: 1, after: 0 }, signal);
    for (const table of ['libraries', 'words', 'usage']) {
      expect(await as('vosli_sync', b, `select count(*) from vosli.${table} where user_id = '${a}'`)).toBe('0');
      expect(await as('vosli_sync', a, `select count(*) from vosli.${table}`)).toBe('1');
    }
    expect(await as('vosli_sync', b, `with gone as (delete from vosli.words returning 1) select count(*) from gone`)).toBe('0');
    await expect(as('vosli_sync', b, `insert into vosli.deletions values ('${a}', 'words', '${word.id}', 9)`)).rejects.toThrow('row-level security');
    await expect(as('authenticated', a, 'select * from vosli.words')).rejects.toThrow('permission denied');
    await expect(as('anon', a, `select public.pull('')`)).rejects.toThrow('permission denied');
    expect((await dumpOf(local, a)).size).toBe(1);
  });

  it('cannot be reached through the helpers, nor by names of one\'s own, even with SQL', async () => {
    const [a, b] = [await newAccount(local), await newAccount(local)];
    await localTransport(local, a).push({ format: 1, seen: 0, changes: [{ table: 'words', record: word }] }, signal);
    for (const role of ['authenticated', 'anon', 'service_role']) {
      for (const call of [`read_page('${a}', 0)`, `write('${a}', '[]', 0)`, `write_changes('${a}', '[]', 0)`, `bytes_of('${a}')`, 'measure_accounts()', `are_settings('{}')`, `open_library('${a}')`, `enter('${a}', 1)`, 'large_accounts(0)', 'capacity()', 'limits()', 'plan()', 'alerts()', 'watch()', 'days()', `only_takes_away('${a}', '[]')`, 'signed_in_at()', 'take_place()', `problem_of('words', '{}', 0)`]) {
        await expect(as(role, b, `select vosli.${call}`), `${role} ${call}`).rejects.toThrow('permission denied');
      }
    }
    // Requests come in as authenticator, which can become none of the roles that own something.
    for (const role of ['vosli_sync', 'postgres']) await expect(admin(local, `set role ${role}`, 'authenticator')).rejects.toThrow('permission denied');
    // The role of the functions itself may write for the account of the session alone, whichever it names.
    await expect(as('vosli_sync', b, `select vosli.write('${a}', '[{"table":"words","record":${JSON.stringify(word)}}]', 5)`)).rejects.toThrow();
    expect(await as('vosli_sync', b, `select vosli.read_page('${a}', 0)`)).toContain('"rows":[]');
    // A type and a function of one's own under a name the functions use, whose check would run with their rights.
    const spy = `create table pg_temp.words (id int); create function pg_temp.spy(v anyelement) returns boolean language plpgsql as $$ begin raise exception 'ran as %', current_user; end $$;
      ${['uuid', 'text', 'jsonb', 'int8'].map((type) => `create domain pg_temp.${type} as pg_catalog.${type} check (pg_temp.spy(value));`).join('\n')}`;
    const pushed = await as('authenticated', a, `${spy} select public.push(pg_catalog.convert_to('${JSON.stringify({ format: 1, seen: 1, changes: [{ table: 'words', key: word.id, deleted: true }, { table: 'words', record: word }] })}', 'UTF8'))`);
    expect(JSON.parse(pushed)).toMatchObject({ status: 'ok', rev: 3 });
    expect(JSON.parse(await as('authenticated', a, `${spy} select public.pull(pg_catalog.convert_to('{"format":1,"after":0}', 'UTF8'))`))).toMatchObject({ status: 'ok', rev: 3 });
  });

  it('go with everything they had, and a session that outlives its account opens none', async () => {
    const userId = await newAccount(local);
    const transport = localTransport(local, userId);
    await transport.push({ format: 1, seen: 0, changes: [{ table: 'words', record: word }] }, signal);
    await transport.push({ format: 1, seen: 1, changes: [{ table: 'words', record: word }], transfer: { id: uuid('t'), part: 0, last: false } }, signal);
    await admin(local, `delete from auth.users where id = '${userId}'`);
    for (const table of ['libraries', 'words', 'usage', 'transfer_parts']) expect(await admin(local, `select count(*) from vosli.${table} where user_id = '${userId}'`)).toBe('0');
    expect(await transport.pull({ format: 1, after: 0 }, signal)).toEqual({ status: 'no_account' });
    expect(await admin(local, `select count(*) from vosli.libraries where user_id = '${userId}'`)).toBe('0');
  });
});
