import { currentLocale } from '../i18n/locale';
import { countLibrary } from '../data/repository';
import { connect, disconnect, emptySync, OtherAccountError, readState, readUnsent, setPaused } from '../data/sync/account';
import type { SyncOutcome } from '../data/sync/engine';
import type { SyncNotice } from '../data/sync/merge';
import { startSync, type SyncRunner } from '../data/sync/runner';
import { onNoted } from '../data/sync/tracking';
import { claimReturn, savePending, type Purpose, type Returned } from './return';
import { countAccountWords, deleteAccount, discardNew, endSession, exchangeCode, googleAddress, newVerifier, problemOfCode, SignInError, transportFor } from './service';
import { clearSession, readGone, readSession, saveGone, saveSession, type Session } from './session';
import { accountHost, accountState, announceAccountChange, announceLibraryChange, setAccount, SIGNED_OUT, type SyncStatus } from './state';

export { SignInError } from './service';

/**
 * Everything the interface can do with an account. Loaded only for a session or when the learner asks to sign in. The
 * synchronization itself is src/data/sync; this decides when it runs and says how it goes.
 */

/** A quick look for changes says nothing; only what takes longer is shown. */
const SHOW_AFTER_MS = 400;
const ASK_AGAIN_MS = 500;
const COUNT_AFTER_MS = 300;
const IN_STEP_MS = 60_000;

let runner: SyncRunner | null = null;
let showing: ReturnType<typeof setTimeout> | undefined;
/** The learner waits for it in a dialog, so an open dialog is no reason to hold back. */
let awaited: ((inStep: boolean) => void) | null = null;

async function whenFree(): Promise<void> {
  while (!awaited && accountHost().isOccupied()) await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
}

/* ---------- What the learner should know ---------- */

const NOTICES_KEY = 'vosli.sync-notices';
const MOST_NOTICES = 100;

function readNotices(): SyncNotice[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(NOTICES_KEY) ?? '[]');
    return Array.isArray(stored) ? (stored as SyncNotice[]).filter((notice) => typeof notice?.kind === 'string' && typeof notice.name === 'string') : [];
  } catch {
    return [];
  }
}

function saveNotices(notices: readonly SyncNotice[]): void {
  try {
    if (notices.length) localStorage.setItem(NOTICES_KEY, JSON.stringify(notices.slice(-MOST_NOTICES)));
    else localStorage.removeItem(NOTICES_KEY);
  } catch {
    // They are still shown until the app closes.
  }
  setAccount({ notices: notices.slice(-MOST_NOTICES) });
}
export const clearNotices = (): void => saveNotices([]);

/** What waits is shown as held or by a decision of its own; these only tell what was settled. */
const TOLD: ReadonlySet<SyncNotice['kind']> = new Set(['text', 'told_apart', 'restarted', 'collection_deleted']);

/** Reads again what the device has that the account does not. */
export async function recount(): Promise<void> {
  const { db } = accountHost();
  const [state, { changes, held }] = await Promise.all([readState(db), readUnsent(db)]);
  setAccount({ syncedAt: state?.syncedAt ?? null, unsent: changes, held });
}

let counting: ReturnType<typeof setTimeout> | undefined;
onNoted(() => {
  clearTimeout(counting);
  if (accountState().email) counting = setTimeout(() => void recount(), COUNT_AFTER_MS);
});

/* ---------- Running ---------- */

function halt(): void {
  runner?.stop();
  runner = null;
  clearTimeout(showing);
  awaited?.(false);
}

const LATER = { offline: 'offline', usage: 'usage', busy: 'busy', storage: 'storage' } as const satisfies Record<string, SyncStatus>;

async function onOutcome(outcome: SyncOutcome, session: Session): Promise<void> {
  const reported = runner;
  clearTimeout(showing);
  const known = readNotices();
  const told = outcome.report.notices.filter((notice) => TOLD.has(notice.kind) && !known.some(({ kind, id }) => kind === notice.kind && id === notice.id));
  if (told.length) saveNotices([...known, ...told]);
  if (outcome.changed) announceLibraryChange();
  setAccount({ waiting: outcome.waiting.filter(({ reason }) => reason !== 'held' && reason !== 'depends') });
  const noRoom = outcome.status === 'later' && outcome.reason === 'storage';
  if (outcome.status !== 'later' || noRoom) setAccount({ progress: null });
  await recount();
  // Signed out or started over while this was read: what it says belongs to the past.
  if (runner !== reported) return;
  switch (outcome.status) {
    case 'done':
      setAccount({ status: 'done' });
      break;
    case 'later':
      setAccount({ status: LATER[outcome.reason], resumesAt: outcome.reason === 'usage' && outcome.after ? Date.now() + outcome.after : null });
      break;
    case 'off':
      runner = null;
      await settle();
      break;
    case 'stopped':
      runner = null;
      if (outcome.reason === 'account_gone') leave({ gone: true });
      else if (outcome.reason === 'signed_out') {
        const now = readSession();
        // Signed in again meanwhile, here or in another tab: that session goes on.
        if (now?.userId === session.userId && now.refresh !== null && now.refresh === endedRefresh) saveSession({ ...now, access: null, refresh: null });
        await settle();
      } else if (outcome.reason === 'other_account') await settle();
      else setAccount({ status: outcome.reason === 'update_needed' ? 'update' : 'trouble' });
  }
  awaited?.(outcome.status === 'done' || noRoom);
}
/** The refresh token of the session that was last found to have ended. */
let endedRefresh: string | null = null;

async function go(session: Session): Promise<void> {
  const { db } = accountHost();
  const first = (await readState(db))?.syncedAt === null;
  let total = first ? (await readUnsent(db)).changes : 0;
  let sent = 0;
  const transport = transportFor(session.userId, {
    onStart() {
      clearTimeout(showing);
      if (accountState().status !== 'syncing') showing = setTimeout(() => setAccount({ status: 'syncing' }), SHOW_AFTER_MS);
    },
    onEnded(refresh) {
      endedRefresh = refresh;
    },
    onPulled(answer) {
      if (!first || answer.status !== 'ok' || accountState().syncedAt !== null || sent > 0) return;
      setAccount({ progress: { way: 'down', share: answer.more ? (answer.rows.at(-1)?.rev ?? 0) / answer.rev : 1 } });
    },
    onPushed(records) {
      if (!first || accountState().syncedAt !== null) return;
      sent += records;
      total = Math.max(total, sent);
      setAccount({ progress: { way: 'up', share: sent / total } });
    },
  });
  setAccount({ status: first ? 'syncing' : 'starting' });
  runner = startSync(db, transport, {
    whenFree,
    onOutcome: (outcome) => void onOutcome(outcome, session),
    onError(error) {
      console.error('Synchronization failed on this device', error);
      clearTimeout(showing);
      setAccount({ status: 'device' });
      awaited?.(false);
    },
    onChangedElsewhere: () => void whenFree().then(announceLibraryChange).then(recount),
  });
}

/** Forgets the session on this device and says so. The words are not touched here. */
function leave(said: { gone?: boolean } = {}): void {
  halt();
  clearSession();
  saveNotices([]);
  saveGone(said.gone ?? false);
  setAccount({ ...SIGNED_OUT, ...said });
  announceAccountChange();
}

/** One at a time, or two starts at once would run two synchronizations. */
let settling: Promise<void> = Promise.resolve();
/** Looks at who is signed in and what this device belongs to, and goes on from there. */
export function settle(): Promise<void> {
  settling = settling.then(look, look);
  return settling;
}

async function look(): Promise<void> {
  halt();
  const { db } = accountHost();
  const session = readSession();
  if (!session) return setAccount({ ...SIGNED_OUT, gone: accountState().gone || readGone() });
  setAccount({ email: session.email, notices: readNotices(), gone: false, progress: null, waiting: [] });
  await recount();
  if (!session.refresh) return setAccount({ status: 'expired' });
  let state = await readState(db);
  if (!state) {
    // Nothing here that could be mixed up with anything, so there is nothing to ask.
    if (!(await hasLibrary())) await connect(db, session.userId, 'join').catch(ignoreConnected);
    state = await readState(db);
  }
  const other = state !== null && state.userId !== session.userId;
  setAccount({ other });
  if (!state || other) return setAccount({ status: 'choice' });
  if (state.paused) return setAccount({ status: 'paused' });
  await go(session);
}

/** Another tab was faster. */
const ignoreConnected = (error: unknown) => {
  if (!(error instanceof OtherAccountError)) throw error;
};

async function hasLibrary(): Promise<boolean> {
  const { words, collections, reviewLogs } = await countLibrary(accountHost().db);
  return Object.values(words).some(Boolean) || collections > 0 || reviewLogs > 0;
}

/* ---------- What the learner does ---------- */

async function begin(session: Session): Promise<void> {
  const before = readSession();
  saveSession(session);
  saveGone(false);
  if (before?.access) void endSession(before.access);
  setAccount({ gone: false });
  await settle();
  announceAccountChange();
}

/** Leaves for Google. The page comes back to where it is now, and src/account/return.ts knows what for. */
export async function goToGoogle(purpose: Purpose, email: string | null = null): Promise<void> {
  const verifier = newVerifier();
  const userId = purpose === 'delete' ? (readSession()?.userId ?? null) : null;
  // The language tried in the welcome is not saved yet, so it comes along.
  const address = await googleAddress(verifier, `${location.origin}${location.pathname}?lang=${currentLocale()}`, email);
  savePending({ purpose, userId, verifier, at: Date.now() });
  location.assign(address);
}

/** Back from Google. Null if the learner turned back there, which needs no message. */
async function sessionOf({ code, verifier, at, error }: Returned): Promise<Awaited<ReturnType<typeof exchangeCode>> | null> {
  if (code) return exchangeCode(code, verifier, at);
  if (error) throw new SignInError(problemOfCode(error));
  return null;
}
export const claim = claimReturn;

export async function signInReturned(returned: Returned): Promise<boolean> {
  const signedIn = await sessionOf(returned);
  if (signedIn) await begin(signedIn.session);
  return signedIn !== null;
}

/** Before deleting: the same person, signed in anew. Any other account goes again at once and changes nothing here. One made only by this goes altogether. */
export async function confirmReturned(returned: Returned): Promise<boolean> {
  const signedIn = await sessionOf(returned);
  if (!signedIn) return false;
  const { session, isNew } = signedIn;
  const known = readSession();
  if (!known || session.userId !== known.userId || session.userId !== returned.userId) {
    if (isNew) await discardNew(session);
    await endSession(session.access);
    throw new SignInError('other');
  }
  await begin(session);
  return true;
}

/** The words of both sides, for the first-synchronization choice. The account's are null if it cannot be asked now. */
export async function countBoth(): Promise<{ device: number; account: number | null }> {
  const session = readSession();
  const { words } = await countLibrary(accountHost().db);
  return { device: Object.values(words).reduce((sum, count) => sum + count, 0), account: session ? await countAccountWords(session.userId) : null };
}

/** Begins the first synchronization as the learner chose. Whatever this device belonged to before, it leaves first. */
export async function join(how: 'join' | 'replace'): Promise<void> {
  const { db } = accountHost();
  const session = readSession();
  if (!session) return settle();
  halt();
  const state = await readState(db);
  if (state && state.userId !== session.userId) await disconnect(db, 'keep');
  await connect(db, session.userId, how).catch(ignoreConnected);
  await settle();
  announceAccountChange();
}

export async function pause(paused: boolean): Promise<void> {
  await setPaused(accountHost().db, paused);
  await settle();
  announceAccountChange();
}

export function retry(): void {
  if (!runner) return void settle();
  // While the service has asked to wait, what is shown already says so.
  if (runner.wake()) setAccount({ status: 'syncing' });
}

/**
 * Synchronizes now and says whether this device knows all the account holds, and the account all it has room for. A restore
 * or reset for all devices needs no more, and is a way out of a full account.
 */
export async function bringInStep(): Promise<boolean> {
  if (!runner) return false;
  const running = runner;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<boolean>((resolve) => {
      awaited = resolve;
      timer = setTimeout(() => resolve(false), IN_STEP_MS);
      if (!running.wake()) resolve(false);
    });
  } finally {
    clearTimeout(timer);
    awaited = null;
  }
}

/** Signs out here. Works offline too; the words stay on this device or go from it alone. */
export async function signOut(words: 'keep' | 'remove'): Promise<void> {
  const session = readSession();
  halt();
  await disconnect(accountHost().db, words);
  leave();
  void endSession(session?.access ?? null);
}

/**
 * Before a restore or a reset of this device alone, which leaves the account. Nothing runs meanwhile; the first of the two
 * signs out once everything here was replaced, the second goes on if that failed.
 */
export function standAside(): { leave: () => void; goOn: () => void } {
  const session = readSession();
  halt();
  return {
    leave() {
      leave();
      void endSession(session?.access ?? null);
    },
    goOn: () => void settle(),
  };
}

/** Deletes the account with a session signed in to just now, which counts for ten minutes. What is on this device stays. */
export async function removeAccount(): Promise<void> {
  const { db } = accountHost();
  const session = readSession();
  const outcome = session ? await deleteAccount(session.userId) : 'failed';
  if (!session || outcome !== 'done') throw new DeletionError(outcome === 'again');
  halt();
  if ((await readState(db))?.userId === session.userId) await emptySync(db);
  leave({ gone: true });
}
export class DeletionError extends Error {
  override readonly name = 'DeletionError';
  constructor(
    /** Signing in was too long ago and has to be repeated. */
    readonly again: boolean,
  ) {
    super(again ? 'Sign in again' : 'Not deleted');
  }
}
