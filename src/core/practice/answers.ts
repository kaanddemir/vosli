import { normalizeText, type Article } from '../identity';
import type { LearningLanguage } from '../learningLanguage';
import type { Suggestion } from '../issues';
import { neutralMarks, neutralReadings, sameEncoding, withoutAccents } from '../neutral';
import { foldForSearch } from '../search';
import { splitMeanings } from '../vocabulary';
import { progressiveHints, type Hints } from './hints';

/**
 * Decides whether a typed answer is right. Everything here is a fixed, tested rule: there is no
 * scoring and no guessing. A close answer is reported as close but is not counted as correct, so
 * the worst outcome of an uncertain case is one more practice question, not a wrong word learned.
 */
export type AnswerResult = 'correct' | 'article_wrong' | 'article_missing' | 'capitalization' | 'transliteration' | 'typo' | 'other_word' | 'also_valid' | 'unknown_accepted' | 'wrong';
export type Track = 'de_tr' | 'tr_de' | 'article';
/**
 * What a practice question asks. Listening is asked in practice only: it never has a card, a schedule or a
 * stored log, so it stays out of Track, which cards, review logs and backups share.
 */
export type QuestionKind = Track | 'listen';

/** The parts of a saved word that answers depend on. */
export interface AnswerWord {
  id: string;
  /** The word's learning language, which decides how its text is compared. Absent means German, as words always were. */
  language?: LearningLanguage | undefined;
  lemma: string;
  article: Article | null;
  meanings: readonly { text: string }[];
}

/** A saved word the typed text turned out to be, shown so the learner sees what they mixed up. */
interface OtherWord {
  lemma: string;
  article: Article | null;
  meanings: string[];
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

const hit = (result: AnswerResult, other: OtherWord | null = null, note: Evaluation['note'] = null): Evaluation => ({ result, correct: isAccepted(result), note, other });
const asOther = (word: AnswerWord): OtherWord => ({ lemma: word.lemma, article: word.article, meanings: word.meanings.map((meaning) => meaning.text) });

/** Apostrophes vanish (geht's, gehts). Other marks become spaces, so Hallo,wie stays two words. */
const stripMarks = (text: string): string => normalizeText(text.replace(/['’‘`]/gu, '').replace(/[?!.,;:…"„“”«»¿¡]/gu, ' '));

/** Text without its parentheses, then with their content kept: tatil (tatile çıkmak), (sich) freuen. */
function withoutNotes(text: string): string[] {
  if (!/[()]/u.test(text)) return [text];
  const bare = normalizeText(text.replace(/\([^)]*\)?/gu, ' '));
  const kept = normalizeText(text.replace(/[()]/gu, ' '));
  return bare ? [bare, kept] : [kept];
}

/** Every way of writing an entry that counts as writing it: slashes offer alternatives. */
function forms(text: string): string[] {
  return withoutNotes(text).flatMap((form) => form.split('/')).map(normalizeText).filter(Boolean);
}

/** Levenshtein with one swap of neighbours, which only asks whether the distance is at most 1. */
function oneSlip(a: string, b: string): boolean {
  const [x, y] = [[...a], [...b]];
  if (Math.abs(x.length - y.length) > 1 || a === b) return false;
  let at = 0;
  while (at < x.length && at < y.length && x[at] === y[at]) at++;
  const same = (i: number, j: number) => x.slice(i).join('') === y.slice(j).join('');
  if (x.length === y.length) return same(at + 1, at + 1) || (x[at] === y[at + 1] && x[at + 1] === y[at] && same(at + 2, at + 2));
  return x.length > y.length ? same(at + 1, at) : same(at, at + 1);
}

/* ---------- German ---------- */

interface Typed {
  article: Article | null;
  lemma: string;
}

/** der Apfel, Apfel, der and bare Apfel. Case on the article itself never matters. */
function parseTyped(text: string): Typed {
  const value = normalizeText(text);
  const before = /^(der|die|das)\s+(.+)$/iu.exec(value);
  if (before) return { article: before[1]!.toLowerCase() as Article, lemma: before[2]! };
  const after = /^(.+?),\s*(der|die|das)$/iu.exec(value);
  if (after) return { article: after[2]!.toLowerCase() as Article, lemma: after[1]! };
  return { article: null, lemma: value };
}

const lowerStart = (text: string) => text.charAt(0).toLocaleLowerCase('de') + text.slice(1);
const differsOnlyAtStart = (a: string, b: string) => a !== b && lowerStart(a) === lowerStart(b);
const lowerAll = (text: string) => text.toLocaleLowerCase('de');

const UMLAUTS: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const spelledOut = (text: string) => lowerAll(text).replace(/[äöüß]/gu, (letter) => UMLAUTS[letter]!);
const bareLetters = (text: string) => foldForSearch(text);

/** Fuss, Fuess, Fus and Tur for Tür: the letters are right but a German mark was dropped or spelled out. */
const sameWithoutMarks = (typed: string, target: string) => lowerAll(typed) !== lowerAll(target) && (spelledOut(typed) === spelledOut(target) || bareLetters(typed) === bareLetters(target));

/**
 * Every text that counts as the word. Punctuation and spacing do not change it; capitals do. An English word keeps
 * its apostrophes: its and it's are two words.
 */
export const lemmasOf = (word: Pick<AnswerWord, 'lemma' | 'language'>) => (isOther(word) ? forms(sameEncoding(word.lemma)).map(neutralMarks) : forms(word.lemma).map(isEnglish(word) ? englishMarks : stripMarks));

/** The same texts as an answer is held against them: only a German one minds capitals. */
export const lemmaKeysOf = (word: Pick<AnswerWord, 'lemma' | 'language'>): string[] => (isOther(word) ? [...new Set(lemmasOf(word).flatMap(neutralReadings))] : isEnglish(word) ? lemmasOf(word).map(lowerEnglish) : lemmasOf(word));

/**
 * Every text that counts as a meaning. Notes in parentheses, case and punctuation do not change it. Meanings are the
 * learner's own, in any language. A German word's are compared as Turkish, as they always were: kir and kır differ.
 * Another language's may be Turkish or not, so a capital I may be either I: both readings count, while kir and kır
 * still differ.
 */
export const meaningKeysOf = (word: Pick<AnswerWord, 'meanings' | 'language'>) => new Set(word.meanings.flatMap((meaning) => meaningForms(meaning.text, word.language)));

function findSaved(typed: Typed, library: readonly AnswerWord[], self: AnswerWord): AnswerWord[] {
  const lemma = stripMarks(typed.lemma);
  return library.filter((word) => word.id !== self.id && !isEnglish(word) && !isOther(word) && lemmasOf(word).includes(lemma));
}

const samePair = (typed: Typed, word: AnswerWord) => typed.article === word.article;

function evaluateGerman(word: AnswerWord, text: string, requireArticle: boolean, library: readonly AnswerWord[], doubt: DictionaryDoubt): Evaluation {
  const targets = lemmasOf(word);
  // A saved phrase may itself start like an article: das ist gut has no article to take off.
  const whole = stripMarks(text);
  const isPhrase = word.article === null && targets.some((target) => target === whole || differsOnlyAtStart(whole, target));
  const typed = isPhrase ? { article: null, lemma: whole } : parseTyped(text);
  const lemma = stripMarks(typed.lemma);
  if (!lemma) return hit('wrong');

  const offered = doubt.offers.some((offer) => stripMarks(offer.german) === lemma && (offer.article === typed.article || (typed.article === null && doubt.article)));
  const isNoun = word.article !== null;
  const exact = targets.includes(lemma);
  // A capital at the start of a non-noun proves nothing: Danke, danke, Was, was. A noun's capital is spelling.
  const startOnly = !exact && !isNoun && targets.some((target) => differsOnlyAtStart(lemma, target));
  const saved = findSaved(typed, library, word);
  const exactSaved = saved.find((other) => samePair(typed, other)) ?? saved[0] ?? null;

  if (exact || startOnly) {
    if (startOnly && exactSaved) return hit('capitalization', asOther(exactSaved));
    const note = startOnly ? 'case' : null;
    if (word.article === null) {
      if (typed.article === null) return hit('correct', null, note);
      // The saved word has no article to check against, so the learner may well be right.
      return lemma === lowerStart(lemma) ? hit('wrong') : hit('unknown_accepted', null, note);
    }
    if (typed.article === word.article) return hit('correct', null, note);
    if (doubt.article) return hit('correct', null, 'dictionary');
    if (typed.article === null) return requireArticle ? hit('article_missing') : hit('correct', null, note);
    return hit('article_wrong', exactSaved ? asOther(exactSaved) : null);
  }

  if (offered) return hit('unknown_accepted', null, 'dictionary');

  // The same letters with the wrong capitals: der morgen is a misspelled der Morgen, whatever else is saved.
  if (targets.some((target) => target !== lemma && lowerAll(target) === lowerAll(lemma))) return hit('capitalization', exactSaved ? asOther(exactSaved) : null);

  // Another saved word: a real synonym is right, anything else is a mix-up worth naming.
  if (exactSaved) {
    const shared = meaningKeysOf(word);
    const related = [...meaningKeysOf(exactSaved)].some((key) => shared.has(key));
    if (related) {
      const articleFine = typed.article === exactSaved.article || (!requireArticle && typed.article === null);
      return articleFine ? hit('also_valid', asOther(exactSaved)) : hit(typed.article === null ? 'article_missing' : 'article_wrong', asOther(exactSaved));
    }
    return hit('other_word', asOther(exactSaved));
  }

  if (targets.some((target) => sameWithoutMarks(lemma, target))) return hit('transliteration');
  if (targets.some((target) => target.length >= MIN_TYPO_LENGTH && oneSlip(lowerAll(lemma), lowerAll(target)))) return hit('typo');
  return hit('wrong');
}

/* ---------- English ---------- */

const isEnglish = (word: Pick<AnswerWord, 'language'>) => word.language === 'en';

/** Curly and straight apostrophes are one mark, and kept. Other marks become spaces, as in German. */
const englishMarks = (text: string): string => normalizeText(text.replace(/[’‘`]/gu, "'").replace(/[?!.,;:…"„“”«»¿¡]/gu, ' '));
const lowerEnglish = (text: string) => text.toLocaleLowerCase('en');

/**
 * An English word has no article and no gender, so there is nothing to parse off the front: die out is a phrase,
 * not the article die. Capitals never decide a word here: monday is a capitalization slip of Monday, accepted and
 * noted. The other country's spelling is right too, and noted: color for colour. A synonym among the learner's own English words is right; any other saved English word is a mix-up.
 */
function evaluateEnglish(word: AnswerWord, text: string, library: readonly AnswerWord[], doubt: DictionaryDoubt, variants: readonly string[]): Evaluation {
  const typed = englishMarks(text);
  if (!typed) return hit('wrong');
  const targets = lemmasOf(word);
  if (targets.includes(typed)) return hit('correct');
  if (targets.some((target) => lowerEnglish(target) === lowerEnglish(typed))) return hit('correct', null, 'case');
  const among = (texts: readonly string[]) => texts.some((lemma) => lemmasOf({ lemma, language: 'en' }).some((form) => lowerEnglish(form) === lowerEnglish(typed)));
  if (among(variants)) return hit('correct', null, 'variant');
  if (among(doubt.offers.map((offer) => offer.german))) return hit('unknown_accepted', null, 'dictionary');

  const saved = library.filter((other) => other.id !== word.id && isEnglish(other) && lemmasOf(other).some((form) => lowerEnglish(form) === lowerEnglish(typed)));
  const first = saved[0];
  if (first) {
    const shared = meaningKeysOf(word);
    return [...meaningKeysOf(first)].some((key) => shared.has(key)) ? hit('also_valid', asOther(first)) : hit('other_word', asOther(first));
  }
  if (targets.some((target) => target.length >= MIN_TYPO_LENGTH && oneSlip(lowerEnglish(typed), lowerEnglish(target)))) return hit('typo');
  return hit('wrong');
}

/* ---------- Other ---------- */

const isOther = (word: Pick<AnswerWord, 'language'>) => word.language === 'other';
const shares = (a: readonly string[], b: readonly string[]) => a.some((item) => b.includes(item));

/**
 * A word of any language, compared by the rules of none (neutral.ts). Capitals are noted, never wrong, unless the
 * learner saved the text exactly as typed as another word: then it is that word.
 */
function evaluateOther(word: AnswerWord, text: string, library: readonly AnswerWord[]): Evaluation {
  const typed = neutralMarks(text);
  if (!typed) return hit('wrong');
  if (lemmasOf(word).includes(typed)) return hit('correct');
  const readings = neutralReadings(typed);
  const matches = shares(lemmaKeysOf(word), readings);
  const others = library.filter((other) => other.id !== word.id && isOther(other));
  const saved = others.find((other) => lemmasOf(other).includes(typed)) ?? (matches ? undefined : others.find((other) => shares(lemmaKeysOf(other), readings)));
  if (saved) {
    const shared = meaningKeysOf(word);
    return [...meaningKeysOf(saved)].some((key) => shared.has(key)) ? hit('also_valid', asOther(saved)) : hit('other_word', asOther(saved));
  }
  if (matches) return hit('correct', null, 'case');
  return nearMiss(lemmaKeysOf(word), readings);
}

/** What to say about an answer that is not right: only accents differ, or one letter does. */
function nearMiss(targets: readonly string[], readings: readonly string[]): Evaluation {
  if (shares(targets.map(withoutAccents), readings.map(withoutAccents))) return hit('transliteration');
  if (targets.some((target) => [...target].length >= MIN_TYPO_LENGTH && readings.some((reading) => oneSlip(reading, target)))) return hit('typo');
  return hit('wrong');
}

/* ---------- Meanings ---------- */

const turkishKey = (text: string) => stripMarks(text).toLocaleLowerCase('tr');
/** Lowercase without the Turkish rule, so the English I of Idea is i. */
const plainKey = (text: string) => stripMarks(text).toLocaleLowerCase('en');

/** vb., vs. and vd. at the end only trail off: ev vb. is a way of saying ev. */
const withoutTrailOff = (key: string) => key.replace(/\s+(vb|vs|vd)$/u, '');

/** The keys one written meaning is known by: the Turkish reading for a German word, both readings for any other. */
function keysOf(text: string, language: LearningLanguage | undefined): string[] {
  if (language === 'other') return [...new Set(neutralReadings(text).map(withoutTrailOff))];
  const keys = [withoutTrailOff(turkishKey(text))];
  if (language === 'en') keys.push(withoutTrailOff(plainKey(text)));
  return [...new Set(keys.filter(Boolean))];
}

function meaningForms(text: string, language: LearningLanguage | undefined): string[] {
  return forms(language === 'other' ? sameEncoding(text) : text).flatMap((form) => keysOf(form, language));
}

function evaluateTurkish(word: AnswerWord, text: string, library: readonly AnswerWord[]): Evaluation {
  // Only what stands outside parentheses is the answer, as with the saved meanings.
  const parts = splitMeanings(isOther(word) ? sameEncoding(text) : text, word.language)
    .flatMap((part) => (withoutNotes(part)[0] ?? '').split('/'))
    .map((form) => keysOf(form, word.language))
    .filter((keys) => keys.length > 0);
  if (parts.length === 0) return hit('wrong');

  const targets = meaningKeysOf(word);
  const known = (keys: readonly string[]) => keys.some((key) => targets.has(key));
  if (parts.every(known)) return hit('correct');

  const wrongKeys = parts.find((keys) => !known(keys))!;
  const wrongPart = wrongKeys[0]!;
  const other = library.find((candidate) => candidate.id !== word.id && candidate.language === word.language && wrongKeys.some((key) => meaningKeysOf(candidate).has(key)));
  if (other) return hit('other_word', asOther(other));

  const list = [...targets];
  if (isOther(word)) return nearMiss(list, wrongKeys);
  if (list.some((target) => foldForSearch(target) === foldForSearch(wrongPart))) return hit('transliteration');
  if (list.some((target) => [...target].length >= MIN_TYPO_LENGTH && oneSlip(wrongPart, target))) return hit('typo');
  return hit('wrong');
}

/* ---------- Article ---------- */

function evaluateArticle(word: AnswerWord, text: string): Evaluation {
  const value = normalizeText(text);
  const alone = /^(der|die|das)$/iu.exec(value);
  const typed = alone ? { article: alone[1]!.toLowerCase() as Article, lemma: '' } : parseTyped(value);
  if (!typed.article) return hit('wrong');
  if (typed.lemma && !lemmasOf(word).includes(stripMarks(typed.lemma))) return hit('wrong');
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
  // An English word is never asked its article, and its text follows English rules.
  if (isEnglish(word)) return track === 'de_tr' ? evaluateTurkish(word, typed, library) : track === 'article' ? hit('wrong') : evaluateEnglish(word, typed, library, doubt, variants);
  if (isOther(word)) return track === 'de_tr' ? evaluateTurkish(word, typed, library) : track === 'article' ? hit('wrong') : evaluateOther(word, typed, library);
  if (track === 'article') return evaluateArticle(word, typed);
  if (track === 'tr_de') return evaluateGerman(word, typed, !doubt.article, library, doubt);
  // A recording says the word, not its gender, so the article may be left out. One written down must still be right.
  if (track === 'listen') return evaluateGerman(word, typed, false, library, doubt);
  return evaluateTurkish(word, typed, library);
}

/** The part of a meaning a learner is asked for, with its explanation left out. */
const coreOf = (text: string): string => forms(text)[0] ?? normalizeText(text);

/**
 * The text a hint is taken from: one form the answer check accepts, as the learner saved it. German
 * keeps its capitals and its apostrophes; a Turkish meaning loses its notes and a trailing vb.
 * It never includes the article, which is itself part of what is being asked.
 */
export function hintSource({ language, ...saved }: AnswerWord, track: QuestionKind): string {
  const word = language === 'other' ? { lemma: sameEncoding(saved.lemma), meanings: saved.meanings.map(({ text }) => ({ text: sameEncoding(text) })) } : saved;
  if (track === 'article') return '';
  if (track === 'tr_de' || track === 'listen') return forms(word.lemma)[0] ?? '';
  return coreOf(word.meanings[0]?.text ?? '').replace(/\s+(vb|vs|vd)\.?$/iu, '');
}

/** Progressive hints for the answer, or no stages when a hint would give the whole answer away. */
export const hintsFor = (word: AnswerWord, track: QuestionKind): Hints => progressiveHints(hintSource(word, track));
