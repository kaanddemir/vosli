import { writtenForms } from '../../forms';
import { normalizeText } from '../../identity';
import { latinRules } from '../latin';
import type { LanguageRules } from '../rules';

/** Curly and straight apostrophes are one mark, and kept: its and it's are two words. Other marks become spaces. */
export const englishMarks = (text: string): string => normalizeText(text.replace(/[’‘`]/gu, "'").replace(/[?!.,;:…"„“”«»¿¡]/gu, ' '));
export const lowerEnglish = (text: string): string => text.toLocaleLowerCase('en');

export const english: LanguageRules = {
  ...latinRules,
  termForms: (term) => writtenForms(term).map(englishMarks),
  termKeys: (forms) => forms.map(lowerEnglish),
  // Die Hard is a whole title: only a language with articles takes one off a word.
  splitTerm: (text) => ({ article: null, term: normalizeText(text) }),
};
