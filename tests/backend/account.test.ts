import { describe, expect, inject, it } from 'vitest';
import { makeWord } from '../support/fixtures';
import { uuid } from '../support/ids';
import { call, localTransport } from './http';
import { admin, newAccount, tokenOf } from './local';

const local = inject('backend');
const signal = new AbortController().signal;
const seconds = () => Math.floor(Date.now() / 1000);
/** A session in which somebody signed in with Google so many seconds ago, as the sign-in service writes it. */
const signedInAgo = (userId: string, ago: number, method = 'oauth') => tokenOf(userId, { amr: [{ method, timestamp: seconds() - ago }] });
const ask = (token: string, name: string) => call({ url: local.url, token }, name, '{}', { headers: { 'content-type': 'application/json' } });
const exists = (userId: string) => admin(local, `select (select count(*) from auth.users where id = '${userId}') || '/' || (select count(*) from vosli.words where user_id = '${userId}')`);

async function withWords(count: number): Promise<string> {
  const userId = await newAccount(local);
  const changes = Array.from({ length: count }, (_, index) => ({ table: 'words' as const, record: makeWord(uuid(`w${index}`), `Wort${index}`, null, 'x') }));
  expect(await localTransport(local, userId).push({ format: 1, seen: 0, changes }, signal)).toMatchObject({ status: 'ok' });
  return userId;
}

describe('the words of an account', () => {
  it('are counted for its own session alone, as a request like any other', async () => {
    const [mine, empty] = [await withWords(3), await newAccount(local)];
    expect(await (await ask(tokenOf(mine), 'account_words')).json()).toEqual({ status: 'ok', words: 3 });
    expect(await (await ask(tokenOf(empty), 'account_words')).json()).toEqual({ status: 'ok', words: 0 });
    expect((await ask(tokenOf(crypto.randomUUID()), 'account_words')).status).toBe(404);
    expect((await ask(tokenOf(mine, { client_id: 'another-client' }), 'account_words')).status).toBe(403);
    expect(await admin(local, `select requests from vosli.usage where user_id = '${mine}'`)).toBe('2');
  });
});

describe('deleting an account', () => {
  it('takes a sign-in with Google alone, no code, and a renewed token never makes an old one recent', async () => {
    const userId = await withWords(1);
    // As the service renews a session: a token made now, with the moment of the sign-in as it was.
    const renewed = tokenOf(userId, { iat: seconds(), amr: [{ method: 'oauth', timestamp: seconds() - 601 }] });
    const others = [signedInAgo(userId, 5, 'otp'), signedInAgo(userId, 5, 'password'), signedInAgo(userId, 5, 'totp'), signedInAgo(userId, 5, 'anonymous'), tokenOf(userId, { amr: [{ method: 'token_refresh', timestamp: seconds() }, { method: 'oauth', timestamp: seconds() - 700 }] })];
    for (const token of [renewed, ...others]) expect((await ask(token, 'delete_account')).status).toBe(403);
    const forged = `${signedInAgo(userId, 5).slice(0, -4)}AAAA`;
    expect((await ask(forged, 'delete_account')).status).toBe(401);
    expect(await exists(userId)).toBe('1/1');
    expect(await (await ask(signedInAgo(userId, 590), 'delete_account')).json()).toEqual({ status: 'ok' });
    expect(await exists(userId)).toBe('0/0');
  });

  it('needs a sign-in just now, whatever the session is otherwise', async () => {
    const userId = await withWords(1);
    const tokens = [tokenOf(userId), signedInAgo(userId, 700), signedInAgo(userId, 5, 'token_refresh'), tokenOf(userId, { amr: [] }), tokenOf(userId, { amr: 'oauth' }), tokenOf(userId, { amr: [{ method: 'oauth' }] }), tokenOf(userId, { amr: ['oauth'] })];
    for (const token of tokens) {
      const answer = await ask(token, 'delete_account');
      expect([answer.status, await answer.json()]).toEqual([403, { status: 'code_needed' }]);
    }
    expect(await exists(userId)).toBe('1/1');
    expect((await ask(tokenOf(userId, { client_id: 'another-client', amr: [{ method: 'oauth', timestamp: seconds() }] }), 'delete_account')).status).toBe(403);
    expect((await fetch(`${local.url}/rpc/delete_account`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(401);
    expect(await exists(userId)).toBe('1/1');
  });

  it('takes everything of it and nothing of another, also at a usage limit, and can be asked for twice', async () => {
    const [mine, other] = [await withWords(2), await withWords(2)];
    await admin(local, `update vosli.usage set sent = 1000000000000 where user_id = '${mine}'`);
    expect((await ask(tokenOf(mine), 'account_words')).status).toBe(429);
    for (let times = 0; times < 2; times++) expect(await (await ask(signedInAgo(mine, 30), 'delete_account')).json()).toEqual({ status: 'ok' });
    expect([await exists(mine), await exists(other)]).toEqual(['0/0', '1/2']);
    expect(await admin(local, `select count(*) from vosli.usage where user_id = '${mine}'`)).toBe('0');
    // The session goes on for a while and opens nothing.
    expect(await localTransport(local, mine).pull({ format: 1, after: 0 }, signal)).toMatchObject({ status: 'no_account' });
  });
});
