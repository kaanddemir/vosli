import { articleAfter, articleBefore, parseArticle } from '../articles';
import { withoutNotes, writtenForms } from '../forms';
import { normalizeText } from '../identity';
import { rulesOf } from '../languages';
import { articlesOf, type LearningLanguage } from '../languages/capabilities';
import { germanAnswers } from '../languages/de/answers';
import { englishAnswers } from '../languages/en/answers';
import { otherAnswers } from '../languages/other/answers';
import { splitMeanings } from '../meanings';
import { asOther, hit, NO_DOUBT, type AnswerRules, type AnswerWord, type DictionaryDoubt, type Evaluation, type QuestionKind } from './evaluation';
import { progressiveHints, type Hints } from './hints';

export { isAccepted, isAnswerResult, NO_DOUBT } from './evaluation';
export type { AnswerResult, AnswerWord, DictionaryDoubt, Evaluation, QuestionKind, Track } from './evaluation';

const ANSWERS: Readonly<Record<LearningLanguage, AnswerRules>> = { de: germanAnswers, en: englishAnswers, other: otherAnswers };

/** Every text that counts as the word. Punctuation and spacing do not change it. */
export const termsOf = (word: Pick<AnswerWord, 'term' | 'language'>): string[] => rulesOf(word.language).termForms(word.term);

/** The same texts as an answer is held against them: only a German one minds capitals. */
export const termKeysOf = (word: Pick<AnswerWord, 'term' | 'language'>): string[] => rulesOf(word.language).termKeys(termsOf(word));

/** vb., vs. and vd. at the end only trail off: ev vb. is a way of saying ev. */
const TRAIL_OFF = /\s+(vb|vs|vd)\.?$/iu;

/** The keys one written meaning is known by. */
const keysOf = (text: string, language: LearningLanguage): string[] => [...new Set(rulesOf(language).meaningReadings(text).map((reading) => reading.replace(TRAIL_OFF, '')).filter(Boolean))];

/**
 * Every text that counts as a meaning. Notes in parentheses, case and punctuation do not change it. Meanings are the
 * learner's own, in any language, whatever the word's is. They may be Turkish or not, so a capital I may be either I:
 * both readings count, while kir and kır still differ.
 */
export const meaningKeysOf = ({ meanings, language }: Pick<AnswerWord, 'meanings' | 'language'>): Set<string> =>
  new Set(meanings.flatMap((text) => writtenForms(rulesOf(language).encode(text)).flatMap((form) => keysOf(form, language))));

const shareMeaning = (a: AnswerWord, b: AnswerWord): boolean => {
  const keys = meaningKeysOf(a);
  return [...meaningKeysOf(b)].some((key) => keys.has(key));
};

function evaluateMeaning(word: AnswerWord, text: string, others: readonly AnswerWord[]): Evaluation {
  // Only what stands outside parentheses is the answer, as with the saved meanings.
  const parts = splitMeanings(rulesOf(word.language).encode(text), word.language)
    .flatMap((part) => (withoutNotes(part)[0] ?? '').split('/'))
    .map((form) => keysOf(form, word.language))
    .filter((keys) => keys.length > 0);
  if (parts.length === 0) return hit('wrong');

  const targets = meaningKeysOf(word);
  const wrong = parts.find((keys) => !keys.some((key) => targets.has(key)));
  if (!wrong) return hit('correct');
  const other = others.find((candidate) => wrong.some((key) => meaningKeysOf(candidate).has(key)));
  return other ? hit('other_word', asOther(other)) : ANSWERS[word.language].nearMeaning([...targets], wrong);
}

/** The article alone, or with the word it belongs to. Only a word of a language with articles is ever asked its own. */
function evaluateArticle(word: AnswerWord, text: string): Evaluation {
  const articles = articlesOf(word.language);
  const value = normalizeText(text);
  const alone = parseArticle(value, articles);
  const typed = alone ? { article: alone, term: '' } : articleBefore(value, articles) ?? articleAfter(value, articles);
  if (!typed) return hit('wrong');
  if (typed.term && !termsOf(word).some((form) => termsOf({ term: typed.term, language: word.language }).includes(form))) return hit('wrong');
  return hit(typed.article === word.article ? 'correct' : 'article_wrong');
}

interface AnswerContext {
  /** All active words, for synonyms and mix-ups. */
  library: readonly AnswerWord[];
  doubt?: DictionaryDoubt;
  /** The dictionary's American or British spellings of the word. */
  variants?: readonly string[];
}

export function evaluateAnswer(word: AnswerWord, track: QuestionKind, typed: string, { library, doubt = NO_DOUBT, variants = [] }: AnswerContext): Evaluation {
  if (track === 'article') return evaluateArticle(word, typed);
  const others = library.filter((other) => other.id !== word.id && other.language === word.language);
  if (track === 'to_meaning') return evaluateMeaning(word, typed, others);
  // A recording says the word, not its gender, so the article may be left out. One written down must still be right.
  const requireArticle = track === 'to_word' && !doubt.article;
  return ANSWERS[word.language].judge({ word, typed, requireArticle, others, isSynonym: (other) => shareMeaning(word, other), doubt, variants });
}

/**
 * The text a hint is taken from: one form the answer check accepts, as the learner saved it. A word keeps its
 * capitals and its apostrophes; a meaning loses its notes and a trailing vb. It never includes the article, which is
 * itself part of what is being asked.
 */
export function hintSource(word: AnswerWord, track: QuestionKind): string {
  if (track === 'article') return '';
  const asked = track === 'to_meaning' ? (word.meanings[0] ?? '') : word.term;
  const form = writtenForms(rulesOf(word.language).encode(asked))[0] ?? '';
  return track === 'to_meaning' ? form.replace(TRAIL_OFF, '') : form;
}

/** Progressive hints for the answer, or no stages when a hint would give the whole answer away. */
export const hintsFor = (word: AnswerWord, track: QuestionKind): Hints => progressiveHints(hintSource(word, track));
