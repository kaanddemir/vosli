import { normalizeText, type Article } from './identity';

/** Reading articles out of text, from the list a language has. A language without articles passes an empty list. */

export interface ArticleAndTerm {
  article: Article | null;
  term: string;
}

/** null means no article; undefined means the text is not an article at all. */
export function parseArticle(value: string, articles: readonly Article[]): Article | null | undefined {
  const cleaned = normalizeText(value).toLowerCase();
  if (['', '-', '–', '—'].includes(cleaned)) return null;
  return articles.find((article) => article === cleaned);
}

/** The article a text begins with, der Apfel, and what follows it. */
export function articleBefore(text: string, articles: readonly Article[]): { article: Article; term: string } | null {
  const [, first = '', term = ''] = /^(\S+)\s+(.+)$/u.exec(text) ?? [];
  const article = first && parseArticle(first, articles);
  return article ? { article, term } : null;
}

/** The article a text ends with, Apfel, der, as word lists print it. */
export function articleAfter(text: string, articles: readonly Article[]): { article: Article; term: string } | null {
  const [, term = '', last = ''] = /^(.+?),\s*([^\s,]+)$/u.exec(text) ?? [];
  const article = last && parseArticle(last, articles);
  return article ? { article, term } : null;
}
