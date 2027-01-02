import { writtenForms } from '../../forms';
import { normalizeText } from '../../identity';
import type { LanguageRules } from '../rules';
import { neutralMarks, neutralReadings, neutralSearch, sameEncoding, withoutDirectionMarks } from './neutral';

/** Commas and semicolons as other scripts write them. Full-width ones are here too, for text split as it was written. */
const COMMAS = ',，،、';
const SEMICOLONS = ';；؛';

const termKeys = (forms: readonly string[]) => [...new Set(forms.flatMap(neutralReadings))];

/** A word of any language, read by the rules of none. */
export const other: LanguageRules = {
  clean: withoutDirectionMarks,
  encode: sameEncoding,
  termForms: (term) => writtenForms(sameEncoding(term)).map(neutralMarks),
  termKeys,
  // An accent or a vowel sign makes another word: año is a fair wrong option for ano.
  spellings: termKeys,
  meaningReadings: neutralReadings,
  meaningMarks: { separators: COMMAS + SEMICOLONS, open: '(（', close: ')）' },
  fold: neutralSearch,
  searchForms: (term) => [neutralSearch(term)],
  // A full-width colon has its space built in.
  lineSeparators: [/\t+/u, /\s*[=＝]\s*/u, /\s+[–—-]\s+/u, new RegExp(`\\s*[${SEMICOLONS}]\\s*`, 'u'), /\s*(?::\s+|：\s*)/u, new RegExp(`\\s*[${COMMAS}]\\s*`, 'u')],
  splitTerm: (text) => ({ article: null, term: normalizeText(text) }),
};
