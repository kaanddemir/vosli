/**
 * The plain values every stored record is made of, whichever way it comes in: typed, imported, restored, and later
 * synchronized. What PostgreSQL could not hold unchanged is refused here first. Pure, so every writer can share it.
 */

const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Any UUID, written small, as newId writes it. */
export const isRecordId = (value: unknown): value is string => typeof value === 'string' && RECORD_ID.test(value);

/** A UUID means the same in capitals, but two spellings of it would be two records here. */
export const canonicalId = (value: string): string => (isRecordId(value.toLowerCase()) ? value.toLowerCase() : value);

const LATEST = Date.UTC(10_000, 0, 1) - 1;
/**
 * A whole millisecond between 1970 and the end of the year 9999, which every device can show. Whether it is likely is
 * not asked: a device whose clock was wrong still made a good record.
 */
export const isMoment = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= LATEST;

/** A place in an order: a position, a page or a row. Small enough for every database's plain integer. */
export const isPlace = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0x7fff_ffff;

/** NUL, or half of a surrogate pair: no text of any language, and not storable everywhere. Read as code points, so a whole pair is one character. */
const BROKEN = /[\0\ud800-\udfff]/gu;
export const hasBrokenText = (text: string): boolean => text.search(BROKEN) !== -1;

/** The text with a visible mark where a character cannot be known. Everything else stays exactly as it was. */
export const repairText = (text: string): string => text.replace(BROKEN, '\ufffd');
