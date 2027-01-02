import type { SyncRecords, SyncTable } from './records';

/**
 * How the engine reaches the cloud, whoever provides it. It is tied to one session, and the account comes from that
 * session alone. A call that fails to answer throws; every answer the service gives is one of the values below.
 */
export interface Transport {
  /** Whose session it is. Asking this makes no request. */
  readonly userId: string;
  pull(request: PullRequest, signal: AbortSignal): Promise<PullAnswer>;
  push(request: PushRequest, signal: AbortSignal): Promise<PushAnswer>;
}

/** Rises when a record gains a field or a table joins. A side that does not know the other's stops and changes nothing. */
export const SYNC_FORMAT = 1;

export type RecordChange = { [T in SyncTable]: { table: T; record: SyncRecords[T] } }[SyncTable];
export interface Deletion {
  table: SyncTable;
  key: string;
  deleted: true;
}
export type Change = RecordChange | Deletion;

export interface PullRequest {
  format: number;
  /** The last revision this device has seen. */
  after: number;
}
/** Everything with a higher revision, in order. `rev` is the account's: with no more pages, all up to it has been seen. */
export type PullAnswer = { status: 'ok'; rows: (Change & { rev: number })[]; rev: number; more: boolean; now: number } | Unavailable;

export interface PushRequest {
  format: number;
  /** The revision the changes build on. Any other means that somebody was faster. */
  seen: number;
  changes: Change[];
  /** A group larger than a request arrives in parts, which the server keeps apart until the last one makes them one. */
  transfer?: { id: string; part: number; last: boolean };
}
export type PushAnswer = { status: 'ok'; rev: number; now: number } | { status: 'stale'; rev: number } | Refused | Unavailable;

export type RefusalCode = 'invalid' | 'too_large' | 'future' | 'broken_link' | 'duplicate';
/** Nothing was written. Asking again unchanged would be refused again. */
export interface Refused {
  status: 'refused';
  code: RefusalCode;
  /** The record that was refused, as far as one can be named. */
  record?: { table: SyncTable; key: string };
}
export type Unavailable =
  /** Nothing is wrong with the request, only with its moment. `after` is in milliseconds. */
  /** `full`: the service has no room, and only what takes away is let in. `storage`: this account has none, and only what leaves it no larger is. */
  | { status: 'wait'; reason: 'usage' | 'busy' | 'full' | 'storage'; after?: number }
  | { status: 'signed_out' | 'no_account' | 'format' };

/** How much goes into one request. The largest sizes are fixed on the server too (`vosli.limits()`). */
export const REQUEST_RECORDS = 2000;
export const REQUEST_BYTES = 1_000_000;
export const LARGEST_REQUEST_BYTES = 4_000_000;
/** Set aside for what surrounds the changes in a request. */
export const REQUEST_ENVELOPE_BYTES = 1000;
export const LARGEST_SETTING_BYTES = 1_000_000;
export const REQUEST_TIMEOUT_MS = 30_000;
