import { normalizeText } from './identity';

/**
 * How long a text and how large a record may be, whichever way it comes in. The only place for these numbers: forms,
 * imports, writers and restores all ask here, and so does synchronization.
 *
 * A length is the number of UTF-16 units after NFC, which is what JavaScript counts. PostgreSQL counts code points, of
 * which there are never more, so the same number there refuses nothing the app accepts. Nothing is ever cut to fit.
 */

/** What a person may write or import into a field. */
export const TERM_MAX = 300;
export const PLURAL_MAX = 300;
/** Each meaning by itself. How many a word may have is only limited by what fits in its record. */
export const MEANING_MAX = 300;
export const COLLECTION_NAME_MAX = 80;

/** What a record may hold at most. Only a restored, merged or synchronized text comes near it. */
export const STORED_TEXT_MAX = 2000;
export const STORED_MEANINGS_MAX = 1000;
/** A word as JSON in UTF-8. Every other learner record stays below it by the length of its texts. */
export const RECORD_BYTES_MAX = 64 * 1024;
/** Set aside in every word for ids, dates and names of fields, so marking a favorite never makes one too large. */
const RECORD_BYTES_FIXED = 512;
/** What the app writes itself: the hash of a file, the name of a scheduler. */
export const STORED_NAME_MAX = 200;

export const textLength = (text: string): number => text.normalize('NFC').length;
/** The length of a field as it would be stored, without spaces around it. */
export const fieldLength = (text: string): number => normalizeText(text).length;

export const isStorableText = (text: string): boolean => textLength(text) <= STORED_TEXT_MAX;

interface WordTexts {
  term: string;
  plural: string | null;
  senseTag: string | null;
  meanings: readonly string[];
  identityKey: string;
}

/** Whether a word fits in one record. The meanings are counted before anything is measured. */
export function isStorableWord({ term, plural, senseTag, meanings, identityKey }: WordTexts): boolean {
  if (meanings.length > STORED_MEANINGS_MAX) return false;
  if (![term, plural ?? '', senseTag ?? '', ...meanings].every(isStorableText)) return false;
  const text = JSON.stringify([identityKey, term, plural, senseTag, meanings]);
  const room = RECORD_BYTES_MAX - RECORD_BYTES_FIXED;
  // No unit takes more than three bytes, so most words need no measuring.
  return text.length * 3 <= room || new TextEncoder().encode(text).length <= room;
}

/** The start of a text, for a name the app suggests. A letter with its marks, or an emoji, is never parted. */
export function startOf(text: string, max: number): string {
  let start = '';
  for (const { segment } of new Intl.Segmenter().segment(normalizeText(text))) {
    if (start.length + segment.length > max) break;
    start += segment;
  }
  return start.trimEnd();
}
