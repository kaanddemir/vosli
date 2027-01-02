import type { ArticleAndTerm } from '../articles';

/**
 * How one learning language reads text: its words, the meanings saved with them, and the lists they are imported
 * from. Every language names all of it, and none falls back to another's. What needs more than reading text, such as
 * judging an answer, checking a dictionary or finding a recording, sits in the language's own folder beside its rules
 * and is loaded only where it is used.
 */
export interface LanguageRules {
  /** The text without marks nobody can see. This is what is saved. */
  clean(text: string): string;
  /** The text in the one encoding that comparing needs. Never saved. */
  encode(text: string): string;
  /** Every text that counts as the word. */
  termForms(term: string): string[];
  /** Those texts as an answer is held against them. */
  termKeys(forms: readonly string[]): string[];
  /** Those texts as the options of one question are told apart. */
  spellings(forms: readonly string[]): string[];
  /** The ways a written meaning may be read. */
  meaningReadings(text: string): string[];
  /** What parts one meaning from the next, and the parentheses that keep them together. */
  meaningMarks: { separators: string; open: string; close: string };
  /** Text as search compares it. */
  fold(text: string): string;
  /** The folded spellings a word is found by. */
  searchForms(term: string): string[];
  /** What a person types between a word and its meaning, strongest first. */
  lineSeparators: readonly RegExp[];
  /** Takes an article off a word in a list. */
  splitTerm(text: string): ArticleAndTerm;
}
