import { articleAfter, articleBefore, type ArticleAndTerm } from '../../articles';
import { normalizeText } from '../../identity';
import { articlesOf } from '../capabilities';

export type GermanArticle = 'der' | 'die' | 'das';
export const GERMAN_ARTICLES = articlesOf('de') as readonly GermanArticle[];

const startsUppercase = (text: string) => {
  const first = text.charAt(0);
  return first !== first.toLocaleLowerCase('de');
};

/**
 * Splits der Apfel and Apfel, der into article and word. An article is only recognized before a
 * capitalized word of at most two parts, so Das ist gut and die deutsche Sprache stay whole.
 */
export function splitArticle(text: string): ArticleAndTerm {
  const value = normalizeText(text);
  const after = articleAfter(value, GERMAN_ARTICLES);
  if (after) return after;
  const before = articleBefore(value, GERMAN_ARTICLES);
  return before && startsUppercase(before.term) && before.term.split(' ').length <= 2 ? before : { article: null, term: value };
}
