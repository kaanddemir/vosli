import { asOther, hit, isTypo, type AnswerRules, type Evaluation, type WordAnswer } from '../../practice/evaluation';
import { latinNearMeaning } from '../latinAnswers';
import { english, englishMarks, lowerEnglish } from './rules';

/**
 * An English word has no article and no gender, so there is nothing to parse off the front: die out is a phrase,
 * not the article die. Capitals never decide a word here: monday is a capitalization slip of Monday, accepted and
 * noted. The other country's spelling is right too, and noted: color for colour. A synonym among the learner's own
 * English words is right; any other saved English word is a mix-up.
 */
function judge({ word, typed: text, others, isSynonym, doubt, variants }: WordAnswer): Evaluation {
  const typed = englishMarks(text);
  if (!typed) return hit('wrong');
  const key = lowerEnglish(typed);
  const matches = (term: string) => english.termForms(term).some((form) => lowerEnglish(form) === key);

  if (english.termForms(word.term).includes(typed)) return hit('correct');
  if (matches(word.term)) return hit('correct', null, 'case');
  if (variants.some(matches)) return hit('correct', null, 'variant');
  if (doubt.offers.some((offer) => matches(offer.term))) return hit('unknown_accepted', null, 'dictionary');

  const saved = others.find((other) => matches(other.term));
  if (saved) return hit(isSynonym(saved) ? 'also_valid' : 'other_word', asOther(saved));
  return hit(english.termForms(word.term).some((form) => isTypo(key, lowerEnglish(form))) ? 'typo' : 'wrong');
}

export const englishAnswers: AnswerRules = { judge, nearMeaning: latinNearMeaning };
