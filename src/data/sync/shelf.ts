import { keyOf, SYNC_TABLES, type SyncRecords, type SyncTable } from './records';

const LINKS = ['wordId', 'collectionId', 'sourceId'] as const;
type Link = (typeof LINKS)[number];

/** One table in memory while it is merged, with what points where. It remembers which records it was asked to change. */
export class Shelf<R extends object> {
  readonly touched = new Set<string>();
  readonly #records: Map<string, R>;
  readonly #linked = new Map<string, Set<string>>();

  constructor(entries: Iterable<[string, R]> = []) {
    this.#records = new Map(entries);
    for (const [key, record] of this.#records) this.#link(key, record);
  }

  get size(): number {
    return this.#records.size;
  }

  get(key: string): R | undefined {
    return this.#records.get(key);
  }

  has(key: string): boolean {
    return this.#records.has(key);
  }

  entries(): [string, R][] {
    return [...this.#records];
  }

  /** The records that point at one other. */
  of(link: Link, id: string): [string, R][] {
    return [...(this.#linked.get(`${link}/${id}`) ?? [])].map((key) => [key, this.#records.get(key)!]);
  }

  put(key: string, record: R): void {
    this.remove(key);
    this.#records.set(key, record);
    this.#link(key, record);
  }

  remove(key: string): void {
    this.touched.add(key);
    const record = this.#records.get(key);
    if (!record) return;
    this.#records.delete(key);
    for (const link of LINKS) if (link in record) this.#linked.get(`${link}/${String(record[link as keyof R])}`)?.delete(key);
  }

  #link(key: string, record: R): void {
    for (const link of LINKS) {
      if (!(link in record)) continue;
      const id = `${link}/${String(record[link as keyof R])}`;
      const keys = this.#linked.get(id);
      if (keys) keys.add(key);
      else this.#linked.set(id, new Set([key]));
    }
  }
}

export type Shelves = { [T in SyncTable]: Shelf<SyncRecords[T]> };

/** A shelf for each table, with nothing marked as changed. */
export function shelvesOf(tables: { [T in SyncTable]?: readonly SyncRecords[T][] }): Shelves {
  return Object.fromEntries(SYNC_TABLES.map((table) => [table, new Shelf((tables[table] ?? []).map((record) => [keyOf(table, record as never), record]))])) as unknown as Shelves;
}
