import { studyDayOf } from '../src/core/studyDay';
import type { Page } from '@playwright/test';
import { SCHEDULER_VERSION } from '../src/core/scheduling/fsrs';
import { DB_NAME } from '../src/data/schema';
import { uuid } from '../tests/support/ids';

/**
 * The learner's database as the browser tests see it: read and written directly, past the app, so a test can start
 * from any library and check exactly what was stored. The app must have opened the page's database first.
 */

type Rows = readonly unknown[];

/** Puts records into any tables in one transaction. A word, collection or source without a language is German, and an answer without an id gets one. */
export const writeTables = (page: Page, tables: Readonly<Record<string, Rows>>): Promise<void> =>
  page.evaluate(
    ([db, data]) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(db);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction(Object.keys(data), 'readwrite');
          for (const [name, rows] of Object.entries(data)) for (const row of rows) tx.objectStore(name).put(['words', 'collections', 'sources'].includes(name) ? { language: 'de', ...(row as object) } : name === 'reviewLogs' ? { id: crypto.randomUUID(), ...(row as object) } : row);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    [DB_NAME, tables] as const,
  );

/** Every record of every table, by table name. Answers come in the order they were given, whatever their ids. */
export const readLibrary = (page: Page): Promise<Record<string, unknown[]>> =>
  page.evaluate(
    (db) =>
      new Promise<Record<string, unknown[]>>((resolve, reject) => {
        const request = indexedDB.open(db);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const names = [...request.result.objectStoreNames];
          const tx = request.result.transaction(names);
          const out: Record<string, unknown[]> = {};
          for (const name of names) {
            const read = tx.objectStore(name).getAll();
            read.onsuccess = () => (out[name] = read.result);
          }
          tx.oncomplete = () => {
            request.result.close();
            (out.reviewLogs as { at: number }[]).sort((a, b) => a.at - b.at);
            resolve(out);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    DB_NAME,
  );

export const readTable = async <T = Record<string, unknown>>(page: Page, table: string): Promise<T[]> => (await readLibrary(page))[table] as T[];
export const countRows = async (page: Page, table: string): Promise<number> => (await readTable(page, table)).length;

/** Removes records by key, or every record of the table when no key is given. */
export const deleteRows = (page: Page, table: string, keys?: readonly (string | string[])[]): Promise<void> =>
  page.evaluate(
    ([db, name, list]) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(db);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction(name, 'readwrite');
          if (list) for (const key of list) tx.objectStore(name).delete(key);
          else tx.objectStore(name).clear();
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    [DB_NAME, table, keys ?? null] as const,
  );

/** Opens a workspace the way a saved choice does. Takes effect when the app loads again. */
export const setLearningLanguage = (page: Page, language: 'de' | 'en' | 'other'): Promise<void> => writeTables(page, { meta: [{ key: 'learningLanguage', value: language }] });

/** A saved word with nothing learned yet. `extra` replaces any field. */
export const wordRecord = (id: string, term: string, article: string | null, meanings: string | readonly string[], extra: Record<string, unknown> = {}) => ({
  id,
  language: 'de',
  identityKey: `${term}|${article ?? ''}`,
  term,
  article,
  pos: article ? 'noun' : 'other',
  plural: null,
  meanings: typeof meanings === 'string' ? [meanings] : meanings,
  senseTag: null,
  favoritedAt: null,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

const ID_FIELDS: ReadonlySet<string> = new Set(['id', 'wordId', 'collectionId', 'sourceId']);
/** Records named for the reader, under real ids. A backup takes no others. */
export const withIds = <T extends Rows>(rows: T): T =>
  rows.map((row) => Object.fromEntries(Object.entries(row as object).map(([key, value]) => [key, ID_FIELDS.has(key) && typeof value === 'string' && !/^[0-9a-f]{8}-/.test(value) ? uuid(value) : value]))) as unknown as T;
export const withIdsIn = <T extends Readonly<Record<string, Rows>>>(tables: T): T => Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, withIds(rows)])) as T;

const DAY = 86_400_000;
/** A card in review, due at a moment, last answered five days before it. */
export const cardRecord = (wordId: string, track: string, due: number) => ({
  wordId,
  track,
  fsrs: { stability: 5, difficulty: 5, dueAt: due, lastReviewAt: due - 5 * DAY, lastReviewDay: studyDayOf(due - 5 * DAY), state: 2, learningStep: 0 },
  schedulerVersion: SCHEDULER_VERSION,
});
