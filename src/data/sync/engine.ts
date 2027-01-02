import { newId } from '../../core/id';
import type { AppDatabase } from '../db';
import { AccountChangedError, applyPulled, BrokenLinkError, PulledDataError } from './apply';
import { emptySync, readState } from './account';
import type { MergeReport } from './merge';
import { bytesOf, nameOf, parts, readOutbox, settle, type Unit, type Waiting } from './outbox';
import { HELD, isHeld, noteKey, type AnyRecord } from './records';
import {
  LARGEST_REQUEST_BYTES,
  REQUEST_BYTES,
  REQUEST_ENVELOPE_BYTES,
  REQUEST_TIMEOUT_MS,
  SYNC_FORMAT,
  type Change,
  type PushAnswer,
  type RefusalCode,
  type Transport,
  type Unavailable,
} from './transport';

/** What the engine keeps between two runs. None of it is needed again after the app was closed. */
export interface SyncMemory {
  /** Sent, without hearing whether it arrived. */
  sent: Map<string, AnyRecord>;
  /** Refused as it is: not asked again until it changes. */
  refused: Map<string, { content: string; code: RefusalCode }>;
  /** The account had no room, and until then what would make it larger is not sent only to hear that again. */
  noRoomUntil: number;
}
export const newSyncMemory = (): SyncMemory => ({ sent: new Map(), refused: new Map(), noRoomUntil: 0 });

export interface SyncOptions {
  memory?: SyncMemory;
  now?: () => number;
  timeoutMs?: number;
  /** Resolves when nothing the learner is in the middle of would change under them: an open question, form or dialog. */
  whenFree?: () => Promise<void>;
}

export type SyncOutcome = {
  /** Something was pulled, so screens have to read again. */
  changed: boolean;
  report: MergeReport;
  /** What stayed behind, and why. The rest went. */
  waiting: Waiting[];
} & (
  | { status: 'done' }
  /** There is no account here, or the learner turned synchronization off. No request was made. */
  | { status: 'off' }
  /** Try again later: after so many milliseconds, if the service said. */
  | { status: 'later'; reason: 'offline' | 'usage' | 'busy' | 'storage'; after?: number }
  /** Trying again changes nothing. */
  | { status: 'stopped'; reason: 'other_account' | 'signed_out' | 'account_gone' | 'update_needed' | 'unreadable'; detail?: string }
);

/** How long an account counts as full if the service does not say. */
const NO_ROOM_MS = 60 * 60_000;

/** How often others may be faster before this device waits its turn. */
const MOST_ROUNDS = 10;

class Interrupted extends Error {
  constructor(readonly answer: Unavailable | { status: 'offline' }) {
    super(answer.status);
  }
}

/** A call that takes too long counts as one that failed: whether it arrived shows with the next pull. */
async function ask<T>(call: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('No answer in time'));
          controller.abort();
        }, timeoutMs);
      }),
    ]);
  } catch {
    throw new Interrupted({ status: 'offline' });
  } finally {
    clearTimeout(timer);
  }
}

async function pullAll(transport: Transport, after: number, timeoutMs: number): Promise<{ changes: Change[]; rev: number }> {
  const changes: Change[] = [];
  for (let cursor = after; ; ) {
    const answer = await ask((signal) => transport.pull({ format: SYNC_FORMAT, after: cursor }, signal), timeoutMs);
    if (answer.status !== 'ok') throw new Interrupted(answer);
    for (const { rev: _, ...change } of answer.rows) changes.push(change as Change);
    if (!answer.more) return { changes, rev: answer.rev };
    const next = answer.rows.at(-1)?.rev ?? cursor;
    if (next <= cursor) throw new PulledDataError('A page did not go on');
    cursor = next;
  }
}

/**
 * Brings the device and the account into step: pulls, merges, sends, and starts over where another device was faster.
 * It may stop at any point. What is on the device stays complete, and the next run goes on from what was agreed.
 */
export async function synchronize(db: AppDatabase, transport: Transport, { memory = newSyncMemory(), now = Date.now, timeoutMs = REQUEST_TIMEOUT_MS, whenFree }: SyncOptions = {}): Promise<SyncOutcome> {
  const { userId } = transport;
  const report: MergeReport = { notices: [], joinedWords: 0, joinedCollections: 0 };
  let changed = false;
  let waiting: Waiting[] = [];
  const outcome = <T extends object>(rest: T) => ({ changed, report, waiting, ...rest });

  const start = await readState(db);
  if (!start || start.paused) return outcome({ status: 'off' });
  if (start.userId !== userId) return outcome({ status: 'stopped', reason: 'other_account' });

  const apply = async (changes: Change[], rev: number, everything: boolean) => {
    await whenFree?.();
    const merged = await applyPulled(db, { userId, changes, rev, everything, sent: memory.sent }, now());
    memory.sent.clear();
    changed ||= changes.length > 0;
    report.joinedWords += merged.joinedWords;
    report.joinedCollections += merged.joinedCollections;
    for (const notice of merged.notices) if (!report.notices.some((known) => known.kind === notice.kind && known.id === notice.id)) report.notices.push(notice);
  };

  try {
    for (let round = 0; round < MOST_ROUNDS; round++) {
      const state = await readState(db);
      if (!state || state.userId !== userId || state.paused) return outcome({ status: 'off' });

      const { changes, rev } = await pullAll(transport, state.cursor, timeoutMs);
      // Another device made room.
      if (changes.some((change) => 'deleted' in change)) memory.noRoomUntil = 0;
      if (changes.length || rev !== state.cursor || state.replace || (await hasUnsettledHeld(db))) {
        try {
          await apply(changes, rev, false);
        } catch (error) {
          if (!(error instanceof BrokenLinkError)) throw error;
          // Something was missed. Everything is read once more and compared, before it counts as an error.
          const all = await pullAll(transport, 0, timeoutMs);
          await apply(all.changes, all.rev, true);
        }
      }

      const outbox = await readOutbox(db);
      if (!outbox || outbox.state.userId !== userId) return outcome({ status: 'off' });
      ({ waiting } = outbox);
      if (outbox.settled.length) await settle(db, userId, outbox.settled, null);
      const result = await send(db, transport, outbox.units, outbox.state.cursor, memory, waiting, now, timeoutMs);
      if (result === 'stale') continue;

      // What changed meanwhile goes next. What waits for a reason does not count.
      const left = await readOutbox(db);
      if (!left || left.state.userId !== userId) return outcome({ status: 'off' });
      if (left.settled.length || left.units.some((unit) => !isRefused(memory, unit) && !waiting.some((entry) => entry.table === unit.table && entry.key === unit.key))) continue;
      await db.transaction('rw', db.sync, async () => {
        const last = await readState(db);
        if (last?.userId === userId) await db.sync.put({ ...last, syncedAt: now() });
      });
      return outcome({ status: 'done' });
    }
    return outcome({ status: 'later', reason: 'busy' });
  } catch (error) {
    // Signed out while a request was out. Nothing of its answer was written.
    if (error instanceof AccountChangedError) return outcome({ status: 'off' });
    if (error instanceof PulledDataError || error instanceof BrokenLinkError) return outcome({ status: 'stopped', reason: 'unreadable', detail: error.message });
    if (!(error instanceof Interrupted)) throw error;
    const { answer } = error;
    switch (answer.status) {
      case 'offline':
        return outcome({ status: 'later', reason: 'offline' });
      case 'wait':
        return outcome({ status: 'later', reason: answer.reason === 'full' ? 'busy' : answer.reason, ...(answer.after === undefined ? {} : { after: answer.after }) });
      case 'format':
        return outcome({ status: 'stopped', reason: 'update_needed' });
      case 'signed_out':
        return outcome({ status: 'stopped', reason: 'signed_out' });
      case 'no_account':
        // Deleted, here or elsewhere. The words stay and the app goes on without one.
        await emptySync(db);
        return outcome({ status: 'stopped', reason: 'account_gone' });
    }
  }
}

/** A copy of the account's that waits for something this device can find out by itself, not for the learner. */
async function hasUnsettledHeld(db: AppDatabase): Promise<boolean> {
  return (await db.sync.where('key').startsWith(HELD).filter((row) => isHeld(row) && (row.why === 'too_large' || row.why === 'scheduler')).count()) > 0;
}

const contentOf = (unit: Unit) => JSON.stringify(unit.changes);
/** Leaves the account no larger, as far as this device can tell. */
const isLighter = (unit: Unit) => unit.items.every(({ record, base }) => !record || (base !== null && bytesOf(record) <= bytesOf(base)));
const isRemoval = (unit: Unit) => unit.changes.every((change) => 'deleted' in change);
const isRefused = (memory: SyncMemory, unit: Unit) => memory.refused.get(noteKey(unit.table, unit.key))?.content === contentOf(unit);

async function send(db: AppDatabase, transport: Transport, units: readonly Unit[], cursor: number, memory: SyncMemory, waiting: Waiting[], now: () => number, timeoutMs: number): Promise<'sent' | 'stale'> {
  const missing = new Set<string>();
  const leave = (unit: Unit, reason: Waiting['reason']) => {
    waiting.push({ table: unit.table, key: unit.key, reason, name: nameOf(unit) });
    for (const item of unit.items) if (item.base === null) missing.add(noteKey(item.table, item.key));
  };
  const gone = new Set<Unit>();
  let seen = cursor;

  const sendPart = async (candidates: readonly Unit[]): Promise<'sent' | 'stale'> => {
    const part = candidates.filter((unit) => {
      if (!unit.needs.some((need) => missing.has(need))) return true;
      leave(unit, 'depends');
      return false;
    });
    if (!part.length) return 'sent';
    const items = part.flatMap((unit) => unit.items);
    for (const { table, key, record } of items) if (record) memory.sent.set(noteKey(table, key), record);
    const answer = await push(transport, seen, part.flatMap((unit) => unit.changes), timeoutMs);
    if (answer.status === 'stale' || answer.status === 'refused') for (const { table, key } of items) memory.sent.delete(noteKey(table, key));
    if (answer.status === 'stale') return 'stale';
    if (answer.status === 'refused') {
      if (part.length === 1) {
        const [unit] = part as [Unit];
        memory.refused.set(noteKey(unit.table, unit.key), { content: contentOf(unit), code: answer.code });
        leave(unit, answer.code);
        return 'sent';
      }
      // One of them is the reason, and the others are to go.
      const half = Math.ceil(part.length / 2);
      return (await sendPart(part.slice(0, half))) === 'stale' ? 'stale' : sendPart(part.slice(half));
    }
    if (answer.status !== 'ok') throw new Interrupted(answer);
    if (!(await settle(db, transport.userId, items, answer.rev))) throw new AccountChangedError();
    for (const { table, key } of items) memory.sent.delete(noteKey(table, key));
    for (const unit of part) gone.add(unit);
    seen = answer.rev;
    return 'sent';
  };

  const ready: Unit[] = [];
  for (const unit of units) {
    if (isRefused(memory, unit)) leave(unit, memory.refused.get(noteKey(unit.table, unit.key))!.code);
    else ready.push(unit);
  }
  const sendAll = async (some: readonly Unit[]) => {
    for (const part of parts(some)) if ((await sendPart(part)) === 'stale') return 'stale';
    return 'sent';
  };
  const left = () => ready.filter((unit) => !gone.has(unit) && !isRefused(memory, unit));
  try {
    const wait = memory.noRoomUntil - now();
    if (wait > 0 && !left().every(isLighter)) throw new Interrupted({ status: 'wait', reason: 'storage', after: wait });
    return await sendAll(ready);
  } catch (error) {
    if (!(error instanceof Interrupted) || error.answer.status !== 'wait' || (error.answer.reason !== 'full' && error.answer.reason !== 'storage')) throw error;
    // No room. What only takes away goes by itself and makes some; the rest stays noted until there is.
    const ofAccount = error.answer.reason === 'storage';
    if (ofAccount) memory.noRoomUntil = now() + (error.answer.after ?? NO_ROOM_MS);
    const before = gone.size;
    if ((await sendAll(left().filter(isRemoval))) === 'stale') return 'stale';
    if (!ofAccount) throw error;
    if ((await sendAll(left().filter(isLighter))) === 'stale') return 'stale';
    if (gone.size === before) throw error;
    // The account is smaller now, so the rest is tried once more.
    memory.noRoomUntil = 0;
    return 'sent';
  }
}

/** One request, or for a group too large for one, as many as it takes. The server shows them together with the last. */
async function push(transport: Transport, seen: number, changes: Change[], timeoutMs: number): Promise<PushAnswer> {
  if (bytesOf(changes) + REQUEST_ENVELOPE_BYTES <= LARGEST_REQUEST_BYTES) return ask((signal) => transport.push({ format: SYNC_FORMAT, seen, changes }, signal), timeoutMs);
  const pieces: Change[][] = [[]];
  let bytes = 0;
  // Answers go first and the card with the last part.
  for (const change of [...changes].sort((a, b) => Number(b.table === 'reviewLogs') - Number(a.table === 'reviewLogs'))) {
    const size = bytesOf(change);
    if (pieces.at(-1)!.length && bytes + size > REQUEST_BYTES) {
      pieces.push([]);
      bytes = 0;
    }
    pieces.at(-1)!.push(change);
    bytes += size + 1;
  }
  const id = newId();
  for (const [part, piece] of pieces.entries()) {
    const last = part === pieces.length - 1;
    const answer = await ask((signal) => transport.push({ format: SYNC_FORMAT, seen, changes: piece, transfer: { id, part, last } }, signal), timeoutMs);
    if (last || answer.status !== 'ok') return answer;
  }
  throw new Error('A transfer has no parts');
}
