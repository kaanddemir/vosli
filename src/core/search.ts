import { rulesOf } from './languages';
import type { LearningLanguage } from './languages/capabilities';

interface Searchable {
  term: string;
  article: string | null;
  plural: string | null;
  meanings: readonly string[];
}

/** Keeps matches in their existing order, with words that start with the query first. */
export function searchWords<T extends Searchable>(words: readonly T[], query: string, language: LearningLanguage): readonly T[] {
  const { fold, searchForms } = rulesOf(language);
  const folded = fold(query);
  if (!folded) return words;
  const first: T[] = [];
  const rest: T[] = [];
  for (const word of words) {
    const forms = searchForms(word.term);
    const others = () => [word.article ? `${word.article} ${word.term}` : '', word.plural ?? '', ...word.meanings];
    if (forms.some((form) => form.startsWith(folded))) first.push(word);
    else if (forms.some((form) => form.includes(folded)) || others().some((text) => fold(text).includes(folded))) rest.push(word);
  }
  return [...first, ...rest];
}
