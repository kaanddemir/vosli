import { identityKey } from '../../src/core/identity';
import { hasArticles } from '../../src/core/languages/capabilities';
import { linkErrors, recordErrors, type Row } from '../../src/data/backupRules';
import { keyOf, SYNC_TABLES, SYNCED_SETTINGS, type AnyRecord, type SyncRecords, type SyncTable } from '../../src/data/sync/records';
import { LARGEST_REQUEST_BYTES, LARGEST_SETTING_BYTES, SYNC_FORMAT, type Change, type PullAnswer, type PullRequest, type PushAnswer, type PushRequest, type RefusalCode, type Transport } from '../../src/data/sync/transport';
import type { Source, Word } from '../../src/data/types';

const DAY = 86_400_000;
const WINDOW = 5 * 60_000;
const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
/** What crosses the network is JSON: undefined is gone, null stays, and nobody shares an object. */
const sent = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type Entry = { rev: number; record: AnyRecord } | { rev: number; deleted: true };
interface Account {
  rev: number;
  /** By table and key. A deletion stays for good, also beside the record that followed it. */
  records: Map<SyncTable, Map<string, Entry & { record: AnyRecord }>>;
  deletions: Map<string, { table: SyncTable; key: string; rev: number }>;
  transfers: Map<string, Change[][]>;
  used: { window: number; requests: number; day: number; sent: number; received: number };
}

class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly record?: { table: SyncTable; key: string },
  ) {
    super(`${code} ${record ? `${record.table}/${record.key}` : ''}`);
  }
}

export const LIMITS = { requests: 300, sent: 300_000_000, received: 500_000_000 };

/**
 * Stands in for the cloud in tests and keeps docs/synchronization.md as the real one must: revisions, checks that do
 * not trust the device, one counter for each account, and a request that is written whole or not at all.
 */
export class SyncServer {
  readonly accounts = new Map<string, Account>();
  readonly limits = { ...LIMITS };
  now = Date.UTC(2026, 5, 1);
  pageRecords = 2000;
  pageBytes = 4_000_000;
  largestRequest = LARGEST_REQUEST_BYTES;
  /** The database has no room left. */
  isFull = false;
  /** What one account may keep, in the bytes of its records as JSON. */
  storage = Infinity;
  requests = 0;
  refusals: Refusal[] = [];

  account(userId: string): Account {
    let account = this.accounts.get(userId);
    if (!account) this.accounts.set(userId, (account = { rev: 0, records: new Map(SYNC_TABLES.map((table) => [table, new Map()])), deletions: new Map(), transfers: new Map(), used: { window: 0, requests: 0, day: 0, sent: 0, received: 0 } }));
    return account;
  }

  /** All records of an account, for comparing with a device. */
  dump(userId: string): Map<string, AnyRecord> {
    return new Map(SYNC_TABLES.flatMap((table) => [...this.account(userId).records.get(table)!].map(([key, { record }]) => [`${table}/${key}`, record] as const)));
  }

  transport(userId: string): Transport {
    return {
      userId,
      pull: async (request) => sent(this.pull(userId, sent(request))),
      push: async (request) => sent(this.push(userId, sent(request))),
    };
  }

  /** Counts first, so a request that is refused has counted too. */
  #count(account: Account, size: number): { status: 'wait'; reason: 'usage'; after: number } | null {
    const { used } = account;
    const [window, day] = [Math.floor(this.now / WINDOW), Math.floor(this.now / DAY)];
    if (used.window !== window) Object.assign(used, { window, requests: 0 });
    if (used.day !== day) Object.assign(used, { day, sent: 0, received: 0 });
    used.requests++;
    used.sent += size;
    this.requests++;
    if (used.sent > this.limits.sent || used.received > this.limits.received) return { status: 'wait', reason: 'usage', after: (day + 1) * DAY - this.now };
    return used.requests > this.limits.requests ? { status: 'wait', reason: 'usage', after: (window + 1) * WINDOW - this.now } : null;
  }

  pull(userId: string, request: PullRequest): PullAnswer {
    if (!this.accounts.has(userId)) return { status: 'no_account' };
    const account = this.account(userId);
    const wait = this.#count(account, bytes(request));
    if (wait) return wait;
    if (request.format !== SYNC_FORMAT) return { status: 'format' };
    const all: (Change & { rev: number })[] = [
      ...[...account.deletions.values()].map(({ table, key, rev }) => ({ table, key, deleted: true as const, rev })),
      ...SYNC_TABLES.flatMap((table) => [...account.records.get(table)!.values()].map(({ record, rev }) => ({ table, record, rev }) as Change & { rev: number })),
    ]
      .filter((row) => row.rev > request.after)
      .sort((a, b) => a.rev - b.rev);
    const rows: (Change & { rev: number })[] = [];
    let size = 0;
    for (const row of all) {
      size += bytes(row);
      if (rows.length && (rows.length >= this.pageRecords || size > this.pageBytes)) break;
      rows.push(row);
    }
    const answer: PullAnswer = { status: 'ok', rows, rev: account.rev, more: rows.length < all.length, now: this.now };
    account.used.received += bytes(answer);
    return answer;
  }

  push(userId: string, request: PushRequest): PushAnswer {
    if (!this.accounts.has(userId)) return { status: 'no_account' };
    const account = this.account(userId);
    const size = bytes(request);
    const wait = this.#count(account, size);
    if (wait) return wait;
    if (request.format !== SYNC_FORMAT) return { status: 'format' };
    if (size > this.largestRequest) return this.#refuse(new Refusal('too_large'));
    if (request.seen !== account.rev) return { status: 'stale', rev: account.rev };
    let { changes } = request;
    const isKnown = (change: Change) => 'deleted' in change && (change.table === 'meta' || account.deletions.has(`${change.table}/${change.key}`) || account.records.get(change.table)!.has(change.key));
    if (this.isFull && (request.transfer || !changes.every(isKnown))) return { status: 'wait', reason: 'full', after: 3_600_000 };
    const held = this.sizeOf(account);
    const noRoom = { status: 'wait', reason: 'storage', after: 3_600_000 } as const;
    if (request.transfer && held >= this.storage) return noRoom;
    if (request.transfer) {
      const { id, part, last } = request.transfer;
      const pieces = account.transfers.get(id) ?? [];
      pieces[part] = changes;
      account.transfers.set(id, pieces);
      if (!last) return { status: 'ok', rev: account.rev, now: this.now };
      account.transfers.delete(id);
      if (pieces.length !== part + 1 || Object.keys(pieces).length !== pieces.length) return this.#refuse(new Refusal('invalid'));
      changes = pieces.flat();
    }
    const undo: (() => void)[] = [];
    const { rev } = account;
    const takesAway = changes.every(isKnown);
    try {
      this.#write(account, changes, undo);
      if (!takesAway && this.sizeOf(account) > Math.max(this.storage, held)) {
        for (const step of undo.reverse()) step();
        account.rev = rev;
        return noRoom;
      }
      return { status: 'ok', rev: account.rev, now: this.now };
    } catch (error) {
      for (const step of undo.reverse()) step();
      account.rev = rev;
      if (error instanceof Refusal) return this.#refuse(error);
      throw error;
    }
  }

  sizeOf(account: Account): number {
    return this.storage === Infinity ? 0 : [...account.records.values()].flatMap((records) => [...records.values()]).reduce((sum, { record }) => sum + bytes(record), 0);
  }

  #refuse(refusal: Refusal): PushAnswer {
    this.refusals.push(refusal);
    return { status: 'refused', code: refusal.code, ...(refusal.record ? { record: refusal.record } : {}) };
  }

  /** Everything is checked before the answer says that it is written, the links between records too. */
  #write(account: Account, changes: readonly Change[], undo: (() => void)[]): void {
    const table = <T extends SyncTable>(name: T) => account.records.get(name) as unknown as Map<string, { rev: number; record: SyncRecords[T] }>;
    const set = (name: SyncTable, key: string, record: AnyRecord | null) => {
      const records = account.records.get(name)!;
      const before = records.get(key);
      undo.push(() => (before ? records.set(key, before) : records.delete(key)));
      if (record) records.set(key, { rev: ++account.rev, record });
      else records.delete(key);
    };
    const cascade = (field: 'wordId' | 'collectionId' | 'sourceId', id: string) => {
      for (const name of ['cards', 'reviewLogs', 'collectionMembers', 'importRows'] as const) for (const [key, { record }] of [...table(name)]) if ((record as unknown as Record<string, unknown>)[field] === id) set(name, key, null);
    };

    for (const change of changes) {
      if (!('deleted' in change)) continue;
      const { table: name, key } = change;
      if (!SYNC_TABLES.includes(name)) throw new Refusal('invalid');
      const id = `${name}/${key}`;
      const before = account.deletions.get(id);
      undo.push(() => (before ? account.deletions.set(id, before) : account.deletions.delete(id)));
      account.deletions.set(id, { table: name, key, rev: ++account.rev });
      if (name === 'words') cascade('wordId', key);
      if (name === 'collections') cascade('collectionId', key);
      if (name === 'sources') cascade('sourceId', key);
      set(name, key, null);
    }

    const incoming = changes.flatMap((change) => ('deleted' in change ? [] : [change]));
    for (const { table: name, record } of incoming) {
      const key = SYNC_TABLES.includes(name) ? keyOf(name, record as never) : '';
      const refuse = (code: RefusalCode) => new Refusal(code, { table: name, key });
      if (!key || 'user_id' in record) throw refuse('invalid');
      if (name === 'meta' && (!SYNCED_SETTINGS.has(key) || bytes(record) > LARGEST_SETTING_BYTES)) throw refuse(SYNCED_SETTINGS.has(key) ? 'too_large' : 'invalid');
      const [error] = recordErrors({ ...Object.fromEntries(SYNC_TABLES.map((other) => [other, []])), [name]: [record] } as Row);
      if (error) throw refuse(error.code === 'too_large' ? 'too_large' : 'invalid');
      if ((name === 'reviewLogs' && (record as SyncRecords['reviewLogs']).at > this.now + DAY) || (name === 'words' && (record as Word).updatedAt > this.now + DAY)) throw refuse('future');
      if (name === 'words' && (record as Word).identityKey !== identityKey((record as Word).term, (record as Word).article, (record as Word).senseTag)) throw refuse('invalid');
      const known = account.records.get(name)!.get(key)?.record;
      if (known && name === 'reviewLogs' && JSON.stringify({ ...known, at: 0, day: 0 }, Object.keys({ ...known, ...record }).sort()) !== JSON.stringify({ ...record, at: 0, day: 0 }, Object.keys({ ...known, ...record }).sort())) throw refuse('invalid');
      if (known && 'language' in known && (record as Word).language !== known.language) throw refuse('invalid');
      set(name, key, record);
    }

    // At the end of the request, so two words may exchange their names in one.
    const link = (name: SyncTable, record: AnyRecord) => {
      const found = <T extends SyncTable>(other: T, key: string) => (table(other).has(key) ? [table(other).get(key)!.record] : []);
      const word = 'wordId' in record ? found('words', record.wordId) : [];
      const list = name === 'collections' ? [record as SyncRecords['collections']] : 'collectionId' in record ? found('collections', record.collectionId) : [];
      const sourceId = list[0]?.sourceId ?? ('sourceId' in record ? record.sourceId : null);
      const [error] = linkErrors({
        words: (name === 'words' ? [record] : word) as unknown as Row[],
        collections: list as unknown as Row[],
        sources: (sourceId ? found('sources', sourceId) : []) as unknown as Row[],
        cards: (name === 'cards' ? [record] : []) as unknown as Row[],
        reviewLogs: (name === 'reviewLogs' ? [record] : []) as unknown as Row[],
        collectionMembers: (name === 'collectionMembers' ? [record] : []) as unknown as Row[],
        importRows: (name === 'importRows' ? [record] : []) as unknown as Row[],
      });
      if (error) throw new Refusal(error.code === 'broken_reference' ? 'broken_link' : 'invalid', { table: name, key: keyOf(name, record as never) });
      if (name === 'words' && (record as Word).article !== null && !hasArticles((record as Word).language)) throw new Refusal('invalid');
    };
    for (const { table: name, record } of incoming) link(name, record);
    // A source that went must have left no list behind.
    for (const change of changes) {
      if ('deleted' in change && change.table === 'sources' && !table('sources').has(change.key)) for (const [key, { record }] of table('collections')) if (record.sourceId === change.key) throw new Refusal('broken_link', { table: 'collections', key });
    }
    for (const [name, unique] of [
      ['words', (record: Word) => `${record.language}|${record.identityKey}`],
      ['sources', (record: Source) => `${record.language}|${record.fileHash}`],
    ] as const) {
      const wrote = incoming.filter((change) => change.table === name);
      if (!wrote.length) continue;
      const holders = new Map<string, string>();
      for (const [key, { record }] of table(name)) {
        const value = unique(record as never);
        if (holders.has(value)) throw new Refusal('duplicate', { table: name, key });
        holders.set(value, key);
      }
    }
  }
}
