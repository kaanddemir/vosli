import type { AnswerResult, AnswerWord, Evaluation } from '../practice/answers';
import type { Grade } from './fsrs';

/**
 * The whole rating policy, chosen by the app so a typed answer never needs a second tap:
 *
 *   the word asked was not recalled, whatever the reason     -> Again
 *   recalled after a hint, or once a small slip was put right -> Hard
 *   recalled with no help                                    -> Good
 *
 * Easy is never given. A typed answer shows that something was recalled, not how effortless that
 * was, and guessing from speed would punish slow typing on a phone.
 */
export function gradeFor(correct: boolean, helped: boolean): Grade {
  if (!correct) return 'again';
  return helped ? 'hard' : 'good';
}

/** The word was there, and only its writing was off: one letter, a capital, an umlaut or accent, or its article left out. */
const SLIPS: ReadonlySet<AnswerResult> = new Set<AnswerResult>(['typo', 'capitalization', 'transliteration', 'article_missing']);

/** An answer that did not count, kept in the session until the one after it is graded. */
export interface FirstTry {
  typed: string;
  result: AnswerResult;
}

export const isSlip = (result: AnswerResult): boolean => SLIPS.has(result);

/**
 * Whether an answer earns one more try before anything is graded, without the right one being shown.
 *   slip     the writing was off: putting it right counts, as Hard
 *   synonym  another saved word that is right too: it says nothing about the word asked, so that one is asked for
 * A real other word one letter away, such as Maus for Haus, is a mix-up and not a slip. A wrong article is a wrong answer.
 */
export function secondChance({ result, other }: Pick<Evaluation, 'result' | 'other'>, anotherWord = false): 'slip' | 'synonym' | null {
  if (result === 'also_valid') return 'synonym';
  return isSlip(result) && !other && !anotherWord ? 'slip' : null;
}

/**
 * Whether an answer got the article of the word asked wrong: another article, or one left out and not then put right.
 * This alone starts a word's article questions. Forgetting the word, or another word's article, says nothing about it.
 */
export function missedArticle(word: Pick<AnswerWord, 'article' | 'term'>, { result, correct, other }: Pick<Evaluation, 'result' | 'correct' | 'other'>, firstTry: FirstTry | null = null): boolean {
  if (word.article === null) return false;
  if (result === 'article_wrong' || result === 'article_missing') return !other || other.term === word.term;
  return !correct && firstTry?.result === 'article_missing';
}

/** The final word on an answer: a synonym alone, right as it is, did not recall the word that was asked. */
export const recalled = ({ result, correct }: Pick<Evaluation, 'result' | 'correct'>): boolean => correct && result !== 'also_valid';
