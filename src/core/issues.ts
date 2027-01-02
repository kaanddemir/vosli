import { stripClosingPunctuation, type Article } from './identity';
import type { LearningLanguage } from './languages/capabilities';

/**
 * What the dictionary can honestly say about one entry. It only ever advises: nothing here changes a
 * word, and a word it does not know is not a wrong word. Turkish is used in one way only, as positive
 * evidence for which sense of a word with several genders is meant. Translations in general are not
 * judged, because the data has Turkish for too few words to call anything wrong.
 */
export type ValidationStatus = 'verified' | 'mismatch' | 'multiple' | 'not_found' | 'unchecked';
export type IssueCode = 'article_wrong' | 'article_sense' | 'article_missing' | 'not_a_noun' | 'capitalization' | 'spelling' | 'old_spelling';

export interface Suggestion {
  term: string;
  article: Article | null;
}

export interface Issue {
  code: IssueCode;
  suggestions: Suggestion[];
}

/** Background for the row's details. Never a warning. */
export type ValidationNote = { kind: 'articles'; articles: Article[] } | { kind: 'inflected'; of: string } | { kind: 'compound'; head: string } | { kind: 'plural' } | { kind: 'variant'; of: string[] };

export interface Validation {
  status: ValidationStatus;
  issues: Issue[];
  note: ValidationNote | null;
}

export const UNCHECKED: Validation = { status: 'unchecked', issues: [], note: null };

/**
 * What a person's "this is fine" is about: this issue on exactly this text, in one learning language. Other text may
 * warn again.
 */
export const dismissalKey = (code: IssueCode, term: string, article: string, language: LearningLanguage): string =>
  `dict:${language}:${code}|${article.trim().toLowerCase()}|${stripClosingPunctuation(term)}`;
export const isDismissalKey = (key: string): boolean => key.startsWith('dict:');

export function openIssues(validation: Validation, term: string, article: string, dismissed: ReadonlySet<string> | readonly string[], language: LearningLanguage): Issue[] {
  const has = (key: string) => (dismissed instanceof Set ? dismissed.has(key) : (dismissed as readonly string[]).includes(key));
  return validation.issues.filter((item) => !has(dismissalKey(item.code, term, article, language)));
}

/** Other spellings of the same word that count as writing it: the American or British one. */
export const variantsIn = (validation: Validation): readonly string[] => (validation.note?.kind === 'variant' ? validation.note.of : []);

/** One learning language's check of an entry: its text, its article if the language has them, and its meanings. */
export type Validate = (term: string, article: string, meaning: string) => Validation;

/** Remembers answers, so unchanged rows are not checked again each time another row changes. */
export function remembered(check: Validate): Validate {
  const known = new Map<string, Validation>();
  return (term, article, meaning) => {
    const key = `${term}\t${article}\t${meaning}`;
    let answer = known.get(key);
    if (!answer) known.set(key, (answer = check(term, article, meaning)));
    return answer;
  };
}
