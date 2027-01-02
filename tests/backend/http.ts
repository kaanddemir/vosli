import type { AnyRecord, SyncTable } from '../../src/data/sync/records';
import { keyOf } from '../../src/data/sync/records';
import type { PullAnswer, PushAnswer, Transport } from '../../src/data/sync/transport';
import { admin, tokenOf, type Local } from './local';

export interface Session {
  url: string;
  token: string;
  /** The project's public key, which its gateway asks for. */
  key?: string;
}

export const call = (session: Session, name: string, body: BodyInit | null, init: RequestInit = {}): Promise<Response> =>
  fetch(`${session.url}/rpc/${name}`, {
    method: 'POST',
    body,
    ...init,
    headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${session.token}`, ...(session.key ? { apikey: session.key } : {}), ...(init.headers as Record<string, string>) },
  });

/** The two calls over HTTP. Whatever does not come from them, as from a gateway, counts as no answer. */
export function transportOf(session: Session, userId: string): Transport & { refusals: string[]; requests: number } {
  const ask = async <T extends PullAnswer | PushAnswer>(name: string, request: unknown, signal: AbortSignal): Promise<T> => {
    transport.requests++;
    const response = await call(session, name, JSON.stringify(request), { signal });
    const answer = (await response.json()) as T;
    if (typeof answer?.status !== 'string') throw new Error(`HTTP ${response.status} ${JSON.stringify(answer)}`);
    if (answer.status === 'refused' && name === 'pull') throw new Error('The request itself is wrong');
    if (answer.status === 'refused') transport.refusals.push(`${answer.code} ${answer.record ? `${answer.record.table}/${answer.record.key}` : ''}`);
    return answer;
  };
  const transport = {
    userId,
    refusals: [] as string[],
    requests: 0,
    pull: (request: unknown, signal: AbortSignal) => ask<PullAnswer>('pull', request, signal),
    push: (request: unknown, signal: AbortSignal) => ask<PushAnswer>('push', request, signal),
  };
  return transport;
}

export const localTransport = (local: Local, userId: string) => transportOf({ url: local.url, token: tokenOf(userId) }, userId);

/** All records of an account, read past the limits. */
export async function dumpOf(local: Local, userId: string): Promise<Map<string, AnyRecord>> {
  const found = new Map<string, AnyRecord>();
  for (let after = 0; ; ) {
    const page = JSON.parse(await admin(local, `select vosli.read_page('${userId}', ${after})`)) as { rows: { table: SyncTable; record?: AnyRecord; rev: number }[]; more: boolean };
    for (const { table, record } of page.rows) if (record) found.set(`${table}/${keyOf(table, record as never)}`, record);
    if (!page.more) return found;
    after = page.rows.at(-1)!.rev;
  }
}
