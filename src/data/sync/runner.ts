import type { AppDatabase } from '../db';
import { newSyncMemory, synchronize, type SyncOptions, type SyncOutcome } from './engine';
import { onNoted } from './tracking';
import type { Transport } from './transport';

/** How soon a change is sent, and how long to wait after a failure. */
const AFTER_CHANGE_MS = 5000;
const FIRST_RETRY_MS = 2000;
const LONGEST_RETRY_MS = 15 * 60_000;

const NAME = 'vosli.sync';

/** How long to wait before trying again: 2, 4, 8 … seconds, or what the service says, and never all devices at once. */
export function retryDelay(failures: number, after: number | undefined, random: () => number): number {
  if (after !== undefined) return after + Math.round(random() * Math.min(after * 0.1, 30_000));
  const most = Math.min(FIRST_RETRY_MS * 2 ** Math.min(failures, 20), LONGEST_RETRY_MS);
  return Math.round(most * (0.5 + random() / 2));
}

export interface RunnerOptions extends Omit<SyncOptions, 'memory'> {
  onOutcome?: (outcome: SyncOutcome) => void;
  /** The device itself failed, not the service. */
  onError?: (error: unknown) => void;
  /** Another tab changed the data, so this one has to read again. */
  onChangedElsewhere?: () => void;
  random?: () => number;
}

export interface SyncRunner {
  /** Goes now, as when the app comes back into view. False while a wait the service asked for goes on. */
  wake(): boolean;
  stop(): void;
}

/** One tab at a time works for all of them. Without locks in the browser, revisions still keep the data right. */
async function alone<T>(work: () => Promise<T>): Promise<T | null> {
  if (typeof navigator === 'undefined' || !navigator.locks) return work();
  return navigator.locks.request(NAME, { ifAvailable: true }, async (lock) => (lock ? work() : null));
}

/**
 * Keeps the device in step while the app is open: at the start, soon after a change, when it comes back into view and
 * when the connection returns. Nothing starts this without an account.
 */
export function startSync(db: AppDatabase, transport: Transport, { onOutcome, onError, onChangedElsewhere, random = Math.random, ...options }: RunnerOptions = {}): SyncRunner {
  const memory = newSyncMemory();
  const now = options.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dueAt = Infinity;
  let running = false;
  let again = false;
  let stopped = false;
  let failures = 0;
  /** After a failure nothing goes before this, however much changes. */
  let notBefore = 0;
  /** The service asked for it, so the learner coming back does not shorten it. */
  let asked = false;

  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME);
  if (channel) channel.onmessage = () => onChangedElsewhere?.();

  /** The earliest of all reasons to go counts. */
  const plan = (delay: number) => {
    if (stopped) return;
    const at = Math.max(now() + delay, notBefore);
    if (timer !== undefined && at >= dueAt) return;
    clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(() => void run(), at - now());
  };

  const run = async () => {
    timer = undefined;
    dueAt = Infinity;
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const outcome = await alone(() => synchronize(db, transport, { ...options, memory }));
      if (stopped) return;
      if (outcome === null) {
        // The other tab may have read before the last change here.
        plan(AFTER_CHANGE_MS);
        return;
      }
      if (outcome.changed) channel?.postMessage('changed');
      if (outcome.status === 'later') {
        const delay = retryDelay(failures++, outcome.after, random);
        // An account without room gets some from what the learner does next, so that goes as soon as ever.
        const isWaiting = outcome.reason !== 'storage';
        notBefore = isWaiting ? now() + delay : 0;
        asked = isWaiting && outcome.after !== undefined;
        if (!isWaiting) failures = 0;
        plan(delay);
      } else {
        failures = 0;
        notBefore = 0;
      }
      if (outcome.status === 'stopped' || outcome.status === 'off') stop();
      onOutcome?.(outcome);
    } catch (error) {
      // Nothing was changed, as when the device is out of room. What waits still waits.
      notBefore = now() + retryDelay(failures++, undefined, random);
      asked = false;
      plan(0);
      onError?.(error);
    } finally {
      running = false;
      if (again) {
        again = false;
        plan(0);
      }
    }
  };

  const wake = () => {
    failures = 0;
    memory.noRoomUntil = 0;
    if (!asked) notBefore = 0;
    plan(0);
    return notBefore <= now();
  };
  const onVisible = () => document.visibilityState === 'visible' && wake();
  const stopListening = onNoted(() => plan(AFTER_CHANGE_MS));
  if (typeof window !== 'undefined') window.addEventListener('online', wake);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);

  function stop() {
    stopped = true;
    clearTimeout(timer);
    stopListening();
    channel?.close();
    if (typeof window !== 'undefined') window.removeEventListener('online', wake);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  }

  plan(0);
  return { wake, stop };
}
