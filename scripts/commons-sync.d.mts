/** Types for commons-sync.mjs, so its tests are checked like the app. */
import type { AudioChoice, AudioEntry, Confirmed } from './dictionary-audio.mjs';

export class LockError extends Error {}
export function acquireLock(path: string, options?: { recoverStale?: boolean }): { release(): void };
export function saveCache(path: string, cache: Map<string, Confirmed | false>, options?: { categories?: boolean }): void;

type Query = { query: Record<string, never>; continue?: Record<string, string> };
export function commonsApi(options: { fetchImpl?: SyncOptions['fetchImpl']; sleep?: SyncOptions['sleep']; log?: SyncOptions['log']; userAgent: string }): (parameters: Record<string, string>) => Promise<Query>;
export interface Listed {
  titles: string[];
  next: Record<string, string> | null;
}
export function listCategory(api: ReturnType<typeof commonsApi>, category: string, options?: { sleep?: SyncOptions['sleep']; pauseMs?: number; from?: Listed; onPage?: (listed: Listed) => void }): Promise<string[]>;

type Recordings = Map<string, AudioEntry[]>;
export interface SyncOptions {
  cachePath: string;
  recordings: Recordings | (() => Promise<{ recordings: Recordings; weight?: Map<string, number> }>);
  weight?: Map<string, number>;
  refresh?: boolean;
  recoverStale?: boolean;
  deadline?: number;
  shouldStop?: () => boolean;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  userAgent?: string;
  batch?: number;
  pauseMs?: number;
  saveEvery?: number;
  now?: () => number;
  categorize?: ((categories: string) => string) | null;
  choose?: (entries: AudioEntry[], lookup: (name: string) => Confirmed | false | undefined, word: string) => AudioChoice;
  recheck?: (found: Confirmed | false) => boolean;
}
export function syncCommons(options: SyncOptions): Promise<{ requests: number; checked: number; stillToCheck: number; minutes: number }>;
