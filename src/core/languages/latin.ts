import { normalizeText } from '../identity';
import { foldForSearch, spelledOut } from '../fold';
import type { LanguageRules } from './rules';

/** What German and English share: the Latin alphabet, and meanings that may be Turkish. */

/** Apostrophes vanish (geht's, gehts). Other marks become spaces, so Hallo,wie stays two words. */
export const stripMarks = (text: string): string => normalizeText(text.replace(/['’‘`]/gu, '').replace(/[?!.,;:…"„“”«»¿¡]/gu, ' '));

const same = (text: string) => text;

export const latinRules = {
  clean: same,
  encode: same,
  spellings: (forms) => [...new Set(forms.map(spelledOut))],
  /** The Turkish and the plain reading, Turkish first: the I of Idea is i in one and ı in the other. */
  meaningReadings: (text) => [stripMarks(text).toLocaleLowerCase('tr'), stripMarks(text).toLowerCase()],
  meaningMarks: { separators: ',;', open: '(', close: ')' },
  fold: foldForSearch,
  searchForms: (term) => [foldForSearch(term), spelledOut(term)],
  // Hyphens need spaces: E-Mail is one word.
  lineSeparators: [/\t+/u, /\s*=\s*/u, /\s+[–—-]\s+/u, /\s*;\s*/u, /\s*:\s+/u, /\s*,\s*/u],
} satisfies Partial<LanguageRules>;
