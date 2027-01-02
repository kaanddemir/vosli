import type { GermanArticle } from '../../core/languages/de/articles';

/**
 * The words of the Essentials: A1, A2 and B1, each for German and English, one file per set beside this one.
 *
 * The selection and the meanings are Vosli's own; no exam provider's list is a source. What it was checked against:
 *
 * - Level: The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved
 *   from https://www.cefr-j.org/download.html on 24/12/2026. English words by their own level, never earlier
 *   except for everyday words it lists late (A1 next, without, understand, sometimes, finger, foot; A2 friendly,
 *   pain, season, suddenly; B1 environment, energy, colleague, employee, employer, salary, contract); German words by the level of their English meaning, as a guide.
 * - German beginner words: TUFS Basic Vocabulary (CC BY 4.0), Kawaguchi 2007, in the edition of Bond et al. 2020.
 * - Gaps and how common a word is: google-books-ngram-frequency by orgtre (CC BY 3.0). None of its data is copied.
 *
 * The levels are a guide: no set is an official CEFR list, nor all of a level. A word stands in one set of its
 * language only. Where two words of a language share a meaning, a note in parentheses tells them apart: he is
 * o (erkek) and she is o (kadın). A note is shown but never has to be typed.
 *
 * Several meanings of one word are separate entries, as they would be when typed with commas. Once added, the words
 * are ordinary words in an ordinary collection, the learner's to change.
 */
export interface StarterEntry {
  term: string;
  article: GermanArticle | null;
  plural: string | null;
  /** By language; never the one being learned. */
  meanings: Readonly<Partial<Record<'en' | 'tr' | 'de', readonly string[]>>>;
}

type Texts = string | readonly string[];
const list = (texts: Texts): readonly string[] => (typeof texts === 'string' ? [texts] : texts);

/** A German noun, with its plural where one is in use. */
export const noun = (article: GermanArticle, term: string, plural: string | null, en: Texts, tr: Texts): StarterEntry => ({ term, article, plural, meanings: { en: list(en), tr: list(tr) } });

/** Any other German word or phrase. */
export const german = (term: string, en: Texts, tr: Texts): StarterEntry => ({ term, article: null, plural: null, meanings: { en: list(en), tr: list(tr) } });

/** An English word, in American spelling. A German noun among its meanings stands without its article, as a German speaker would type it. */
export const english = (term: string, tr: Texts, de: Texts): StarterEntry => ({ term, article: null, plural: null, meanings: { tr: list(tr), de: list(de) } });
