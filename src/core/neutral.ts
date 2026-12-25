import { normalizeText } from './identity';

/**
 * How text is compared in the Other workspace, where a word may be of any language. Only differences no language
 * gives a meaning are set aside: how a character is encoded, direction marks nobody sees, punctuation and capitals.
 * Accents, vowel signs, voicing marks and every other letter stay different. Text is saved as it was written; these
 * forms are only for comparing.
 */

/** Marks that steer mixed right-to-left text and are never seen. The joiners stay: Persian and Hindi spell with them. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;
export const withoutDirectionMarks = (text: string): string => text.replace(DIRECTION_MARKS, '');

/**
 * Characters with a second encoding for the same letter: Latin ligatures, Arabic presentation forms, full-width and
 * half-width forms, and Thai and Lao am. Not all of NFKC, which would also make x² and x2, or ① and 1, the same.
 */
const SAME_LETTER = /[\ufb00-\ufdff\ufe70-\ufefc\uff01-\uffee]+|[\u0e33\u0eb3]/gu;
export const sameEncoding = (text: string): string => withoutDirectionMarks(text).replace(SAME_LETTER, (run) => run.normalize('NFKC')).normalize('NFC');

/** Commas and semicolons as other scripts write them. Full-width ones are here too, for text split as it was written. */
export const OTHER_COMMAS = ',，،、';
export const OTHER_SEMICOLONS = ';；؛';

/** Apostrophes are kept as one mark; they are letters or spelling in many languages. Other punctuation becomes a space. */
export const neutralMarks = (text: string): string => normalizeText(sameEncoding(text).replace(/[’‘`]/gu, "'").replace(/[?!.,;:…"„“”«»‹›¿¡。、「」『』《》〈〉،؛؟۔।॥]/gu, ' '));

/**
 * The lowercase readings of a text. A capital I is the only letter whose small form depends on the language, so a
 * text with one reads both ways, as i and as Turkish ı. Written small, i and ı are never the same: kir is not kır.
 */
export function neutralReadings(text: string): string[] {
  const marked = neutralMarks(text).replace(/İ/gu, 'i');
  return [...new Set([marked.toLowerCase(), marked.replace(/I(?!\u0307)/gu, 'ı').toLowerCase()])].filter(Boolean);
}

/** Accents of Latin, Greek and Cyrillic letters, Arabic short vowels and Hebrew points: what a writer may leave out. */
const OPTIONAL_MARKS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u0652\u0670]/gu;
/** Only for naming a near miss and for lenient search. It never makes an answer right. */
export const withoutAccents = (text: string): string => text.normalize('NFD').replace(OPTIONAL_MARKS, '').normalize('NFC');

/** Lets a learner find a word without its accents or the right form of a character, in any script. */
export const neutralSearch = (text: string): string => normalizeText(withoutAccents(sameEncoding(text).replace(/İ/gu, 'i').toLowerCase()).replace(/ı/gu, 'i'));
