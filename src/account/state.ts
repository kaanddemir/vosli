import type { AppDatabase } from '../data/db';
import type { SyncNotice } from '../data/sync/merge';
import type { Waiting } from '../data/sync/outbox';
import type { Held } from '../data/sync/records';
import { readGone, readSession, saveGone } from './session';

/**
 * What the interface knows about the account. This is all of it that is loaded without one: the code that signs in and
 * synchronizes comes only when there is a session or the learner asks for one.
 */
export type SyncStatus =
  | 'starting'
  /** Signed in, but this device's words and the account's are not joined yet: the learner decides how. */
  | 'choice'
  | 'syncing'
  | 'done'
  | 'offline'
  | 'usage'
  | 'busy'
  /** The account has no room for more. What takes away still goes. */
  | 'storage'
  /** The service no longer knows the session. */
  | 'expired'
  /** Turned off by the learner. */
  | 'paused'
  | 'update'
  /** What arrived cannot be read. */
  | 'trouble'
  /** The device itself failed, as when it is full. */
  | 'device';

export interface AccountState {
  /** Null without an account. */
  email: string | null;
  status: SyncStatus;
  syncedAt: number | null;
  /** With 'usage': when the service takes requests again. */
  resumesAt: number | null;
  /** Records with a change the account does not have. */
  unsent: number;
  held: Held[];
  /** What was refused or does not fit, by name. The rest went. */
  waiting: Waiting[];
  notices: SyncNotice[];
  /** The first synchronization is under way: which way, and how much of it is done, from 0 to 1. */
  progress: { way: 'down' | 'up'; share: number } | null;
  /** This device still belongs to another account than the one signed in. */
  other: boolean;
  /** The account was deleted, here or on another device. Said until the learner has seen it. */
  gone: boolean;
}

export const SIGNED_OUT: AccountState = { email: null, status: 'starting', syncedAt: null, resumesAt: null, unsent: 0, held: [], waiting: [], notices: [], progress: null, other: false, gone: false };

let state: AccountState = SIGNED_OUT;
const listeners = new Set<() => void>();
export const accountState = (): AccountState => state;
export function setAccount(next: Partial<AccountState>): void {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}
export function onAccountChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function sawGone(): void {
  saveGone(false);
  setAccount({ gone: false });
}

/** Synchronization wrote to the library, so what is on screen has to be read again. */
const readers = new Set<() => void>();
export const announceLibraryChange = (): void => {
  for (const reader of [...readers]) reader();
};
export function onLibraryChange(reader: () => void): () => void {
  readers.add(reader);
  return () => readers.delete(reader);
}

export interface AccountHost {
  db: AppDatabase;
  /** The learner is in the middle of something that must not change under them. */
  isOccupied: () => boolean;
}
let host: AccountHost | null = null;
export const accountHost = (): AccountHost => {
  if (!host) throw new Error('The database is not open yet');
  return host;
};

export const loadControl = () => import('./control');

/** Kept open, since a channel does not hear itself: a second one here would tell this tab its own news. */
let channel: BroadcastChannel | null = null;
/** Other tabs look again at who is signed in and what this device belongs to. */
export const announceAccountChange = (): void => channel?.postMessage('changed');

/** Once the database is open. Without a session it only listens for one from another tab. */
export function openAccount(next: AccountHost): () => void {
  host = next;
  if (readGone() && !readSession()) setAccount({ gone: true });
  const look = () => {
    const session = readSession();
    if (!session && !state.email) return;
    if (session) setAccount({ email: session.email });
    void loadControl().then((control) => control.settle());
  };
  look();
  const own = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('vosli.account');
  if (own) own.onmessage = look;
  channel = own;
  return () => {
    own?.close();
    if (channel === own) channel = null;
  };
}
