import type { Article } from '../identity';
import type { Suggestion } from '../issues';
import type { LearningLanguage } from '../languages/capabilities';

/**
 * Decides whether a typed answer is right. Everything here is a fixed, tested rule: there is no
 * scoring and no guessing. A close answer is reported as close but is not counted as correct, so
 * the worst outcome of an uncertain case is one more practice question, not a wrong word learned.
 */
const RESULTS = ['correct', 'article_wrong', 'article_missing', 'capitalization', 'transliteration', 'typo', 'other_word', 'also_valid', 'unknown_accepted', 'wrong'] as const;
export type AnswerResult = (typeof RESULTS)[number];
export const isAnswerResult = (value: unknown): value is AnswerResult => (RESULTS as readonly unknown[]).includes(value);
export type Track = 'to_meaning' | 'to_word' | 'article';
/**
 * What a practice question asks. Listening is asked in practice only: it never has a card, a schedule or a
 * stored log, so it stays out of Track, which cards, review logs and backups share.
 */
export type QuestionKind = Track | 'listen';

/** The parts of a saved word that answers depend on. */
export interface AnswerWord {
  id: string;
  /** The word's learning language, which decides how its text is compared. */
  language: LearningLanguage;
  term: string;
  article: Article | null;
  meanings: readonly string[];
}

/** A saved word the typed text turned out to be, shown so the learner sees what they mixed up. */
interface OtherWord {
  term: string;
  article: Article | null;
  meanings: readonly string[];
}

export interface Evaluation {
  result: AnswerResult;
  correct: boolean;
  /** Accepted, but with something worth saying: capital at the start, the dictionary's form, or the other country's spelling. */
  note: 'case' | 'dictionary' | 'variant' | null;
  other: OtherWord | null;
}

/** What the open dictionary warnings mean for one question. Empty for any word without one. */
export interface DictionaryDoubt {
  /** The saved article may be wrong, so the question must not depend on it. */
  article: boolean;
  /** Forms the dictionary offers. Accepted, never presented as the truth. */
  offers: readonly Suggestion[];
}

export const NO_DOUBT: DictionaryDoubt = { article: false, offers: [] };

const ACCEPTED: ReadonlySet<AnswerResult> = new Set<AnswerResult>(['correct', 'also_valid', 'unknown_accepted']);
export const isAccepted = (result: AnswerResult): boolean => ACCEPTED.has(result);

/** Words shorter than this have too many close neighbours to call one letter a slip. */
const MIN_TYPO_LENGTH = 4;

export const hit = (result: AnswerResult, other: OtherWord | null = null, note: Evaluation['note'] = null): Evaluation => ({ result, correct: isAccepted(result), note, other });
export const asOther = (word: AnswerWord): OtherWord => ({ term: word.term, article: word.article, meanings: word.meanings });

/** Levenshtein with one swap of neighbours, which only asks whether the distance is at most 1. */
function isOneSlip(a: string, b: string): boolean {
  const [x, y] = [[...a], [...b]];
  if (Math.abs(x.length - y.length) > 1 || a === b) return false;
  let at = 0;
  while (at < x.length && at < y.length && x[at] === y[at]) at++;
  const same = (i: number, j: number) => x.slice(i).join('') === y.slice(j).join('');
  if (x.length === y.length) return same(at + 1, at + 1) || (x[at] === y[at + 1] && x[at + 1] === y[at] && same(at + 2, at + 2));
  return x.length > y.length ? same(at + 1, at) : same(at, at + 1);
}

/** One letter wrong in a text long enough to call that a slip. */
export const isTypo = (typed: string, target: string): boolean => [...target].length >= MIN_TYPO_LENGTH && isOneSlip(typed, target);

/** What a learning language needs to judge a typed word. */
export interface WordAnswer {
  word: AnswerWord;
  typed: string;
  /** Leaving out the article counts as a mistake. */
  requireArticle: boolean;
  /** The learner's other words of the same language, for synonyms and mix-ups. */
  others: readonly AnswerWord[];
  /** Another saved word shares a meaning with this one, so it is a synonym rather than a mix-up. */
  isSynonym(other: AnswerWord): boolean;
  doubt: DictionaryDoubt;
  /** The dictionary's American or British spellings of the word. */
  variants: readonly string[];
}

/** How a learning language judges answers. It lies in the language's folder, beside its rules for reading text. */
export interface AnswerRules {
  judge(answer: WordAnswer): Evaluation;
  /** What to say about a meaning that is not right. Both sides are keys, as meaningKeysOf gives them. */
  nearMeaning(targets: readonly string[], typed: readonly string[]): Evaluation;
}
