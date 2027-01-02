import type { Article } from '../identity';
import type { LearningLanguage } from '../languages/capabilities';
import { termKeysOf, meaningKeysOf, type Track } from '../practice/answers';

export interface WordText {
  /** Whose rules compare the text. */
  language: LearningLanguage;
  term: string;
  article: Article | null;
  meanings: readonly string[];
}

const shareAny = (a: Iterable<string>, b: Iterable<string>) => {
  const seen = new Set(a);
  return [...b].some((item) => seen.has(item));
};

/**
 * Which schedules an edit makes worthless. Text is compared by the same rules that judge answers,
 * so what an answer could not notice does not count: spacing, punctuation, notes in parentheses,
 * capitals of a meaning. Nothing here guesses how big a change is. Either an old answer is still accepted
 * or it is not.
 *
 *   word: no old form remains       -> meaning to word
 *   meaning: no old meaning remains -> word to meaning, and meaning to word, whose prompt it is
 *   article changed in any way      -> article, and meaning to word, whose answer includes it
 *   word and meaning both           -> all three: this is now a different word
 *
 * A meaning that was added, or removed while another remains, keeps every schedule.
 */
export function affectedTracks(before: WordText, after: WordText): Track[] {
  const term = !shareAny(termKeysOf(before), termKeysOf(after));
  const meaning = !shareAny(meaningKeysOf(before), meaningKeysOf(after));
  const article = before.article !== after.article;
  const tracks = new Set<Track>();
  if (term || meaning || article) tracks.add('to_word');
  if (meaning) tracks.add('to_meaning');
  if (article || (term && meaning)) tracks.add('article');
  return [...tracks];
}
