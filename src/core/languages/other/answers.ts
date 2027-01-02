import { asOther, hit, isTypo, type AnswerRules, type Evaluation, type WordAnswer } from '../../practice/evaluation';
import { neutralMarks, neutralReadings, withoutAccents } from './neutral';
import { other as rules } from './rules';

const shares = (a: readonly string[], b: readonly string[]) => a.some((item) => b.includes(item));

/** Only accents differ, or one letter does. */
function nearMiss(targets: readonly string[], readings: readonly string[]): Evaluation {
  if (shares(targets.map(withoutAccents), readings.map(withoutAccents))) return hit('transliteration');
  return hit(targets.some((target) => readings.some((reading) => isTypo(reading, target))) ? 'typo' : 'wrong');
}

/**
 * A word of any language, compared by the rules of none (neutral.ts). Capitals are noted, never wrong, unless the
 * learner saved the text exactly as typed as another word: then it is that word.
 */
function judge({ word, typed: text, others, isSynonym }: WordAnswer): Evaluation {
  const typed = neutralMarks(text);
  if (!typed) return hit('wrong');
  const targets = rules.termForms(word.term);
  if (targets.includes(typed)) return hit('correct');
  const keysOf = (term: string) => rules.termKeys(rules.termForms(term));
  const readings = neutralReadings(typed);
  const matches = shares(rules.termKeys(targets), readings);
  const saved = others.find((other) => rules.termForms(other.term).includes(typed)) ?? (matches ? undefined : others.find((other) => shares(keysOf(other.term), readings)));
  if (saved) return hit(isSynonym(saved) ? 'also_valid' : 'other_word', asOther(saved));
  return matches ? hit('correct', null, 'case') : nearMiss(rules.termKeys(targets), readings);
}

export const otherAnswers: AnswerRules = { judge, nearMeaning: nearMiss };
