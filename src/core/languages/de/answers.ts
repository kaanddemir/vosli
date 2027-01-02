import { articleAfter, articleBefore, type ArticleAndTerm } from '../../articles';
import { spelledOut } from '../../fold';
import { normalizeText } from '../../identity';
import { asOther, hit, isTypo, type AnswerRules, type AnswerWord, type Evaluation, type WordAnswer } from '../../practice/evaluation';
import { latinNearMeaning, sameLetters } from '../latinAnswers';
import { stripMarks } from '../latin';
import { GERMAN_ARTICLES } from './articles';
import { german } from './rules';

/** der Apfel, Apfel, der and bare Apfel. Case on the article itself never matters. */
function parseTyped(text: string): ArticleAndTerm {
  const value = normalizeText(text);
  return articleBefore(value, GERMAN_ARTICLES) ?? articleAfter(value, GERMAN_ARTICLES) ?? { article: null, term: value };
}

const lowerStart = (text: string) => text.charAt(0).toLocaleLowerCase('de') + text.slice(1);
const differsOnlyAtStart = (a: string, b: string) => a !== b && lowerStart(a) === lowerStart(b);
const lowerAll = (text: string) => text.toLocaleLowerCase('de');

/** Fuss, Fuess, Fus and Tur for Tür: the letters are right but a German mark was dropped or spelled out. */
const sameWithoutMarks = (typed: string, target: string) => lowerAll(typed) !== lowerAll(target) && (spelledOut(typed) === spelledOut(target) || sameLetters(typed, target));

function savedAs(typed: ArticleAndTerm, others: readonly AnswerWord[]): AnswerWord | null {
  const term = stripMarks(typed.term);
  const saved = others.filter((word) => german.termForms(word.term).includes(term));
  return saved.find((word) => word.article === typed.article) ?? saved[0] ?? null;
}

function judge({ word, typed: text, requireArticle, others, isSynonym, doubt }: WordAnswer): Evaluation {
  const targets = german.termForms(word.term);
  // A saved phrase may itself start like an article: das ist gut has no article to take off.
  const whole = stripMarks(text);
  const isPhrase = word.article === null && targets.some((target) => target === whole || differsOnlyAtStart(whole, target));
  const typed = isPhrase ? { article: null, term: whole } : parseTyped(text);
  const term = stripMarks(typed.term);
  if (!term) return hit('wrong');

  const exact = targets.includes(term);
  // A capital at the start of a non-noun proves nothing: Danke, danke, Was, was. A noun's capital is spelling.
  const startOnly = !exact && word.article === null && targets.some((target) => differsOnlyAtStart(term, target));
  const saved = savedAs(typed, others);

  if (exact || startOnly) {
    if (startOnly && saved) return hit('capitalization', asOther(saved));
    const note = startOnly ? 'case' : null;
    if (word.article === null) {
      if (typed.article === null) return hit('correct', null, note);
      // The saved word has no article to check against, so the learner may well be right.
      return term === lowerStart(term) ? hit('wrong') : hit('unknown_accepted', null, note);
    }
    if (typed.article === word.article) return hit('correct', null, note);
    if (doubt.article) return hit('correct', null, 'dictionary');
    if (typed.article === null) return requireArticle ? hit('article_missing') : hit('correct', null, note);
    return hit('article_wrong', saved && asOther(saved));
  }

  if (doubt.offers.some((offer) => stripMarks(offer.term) === term && (offer.article === typed.article || (typed.article === null && doubt.article)))) return hit('unknown_accepted', null, 'dictionary');

  // The same letters with the wrong capitals: der morgen is a misspelled der Morgen, whatever else is saved.
  if (targets.some((target) => lowerAll(target) === lowerAll(term))) return hit('capitalization', saved && asOther(saved));

  // Another saved word: a real synonym is right, anything else is a mix-up worth naming.
  if (saved) {
    if (!isSynonym(saved)) return hit('other_word', asOther(saved));
    const articleFine = typed.article === saved.article || (!requireArticle && typed.article === null);
    return articleFine ? hit('also_valid', asOther(saved)) : hit(typed.article === null ? 'article_missing' : 'article_wrong', asOther(saved));
  }

  if (targets.some((target) => sameWithoutMarks(term, target))) return hit('transliteration');
  return hit(targets.some((target) => isTypo(lowerAll(term), lowerAll(target))) ? 'typo' : 'wrong');
}

export const germanAnswers: AnswerRules = { judge, nearMeaning: latinNearMeaning };
