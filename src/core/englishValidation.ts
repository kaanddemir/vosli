import type { EnglishDictionary, EnglishEntry } from './englishDictionary';
import { stripClosingPunctuation } from './identity';
import { UNCHECKED, type Issue, type IssueCode, type Validation, type ValidationNote } from './issues';
import { MAX_SUGGESTIONS, MIN_SPELL_LENGTH, slipsOf } from './spelling';
import { remembered, type Validate } from './validation';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** A phrase with many words that each have two spellings could multiply without end. */
const MAX_PHRASE_VARIANTS = 8;

const result = (status: 'verified' | 'not_found' | 'unchecked', note: ValidationNote | null = null): Validation => ({ status, issues: [], note });
const issue = (code: IssueCode, words: readonly string[]): Validation => ({ status: 'mismatch', issues: [{ code, suggestions: words.map((german) => ({ german, article: null })) }] satisfies Issue[], note: null });

const lower = (word: string) => word.toLocaleLowerCase('en');
const upperFirst = (word: string) => word.charAt(0).toLocaleUpperCase('en') + word.slice(1);
const straight = (text: string) => text.replace(/[’‘`]/gu, "'").replace(/\s+/gu, ' ').trim();
const withoutMarks = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');

/** Capitals never make an English word unknown: a line may start with one, and a heading may be all capitals. */
const find = (dict: EnglishDictionary, word: string): EnglishEntry | null => dict.lookup(word) ?? (lower(word) !== word ? dict.lookup(lower(word)) ?? dict.lookup(upperFirst(lower(word))) : null);

/** Gives a variant the capital the learner wrote: Colour pairs with Color. */
const likeTyped = (typed: string, variant: string) => (typed !== lower(typed) && typed === upperFirst(lower(typed)) ? upperFirst(variant) : variant);

function noteFor(typed: string, entry: EnglishEntry): ValidationNote | null {
  if (entry.variants.length) return { kind: 'variant', of: entry.variants.map((variant) => likeTyped(typed, variant)) };
  return entry.base ? { kind: 'inflected', of: entry.base } : null;
}

/** The same phrase in the other country's spelling: favourite colour, favorite color. */
function phraseVariants(dict: EnglishDictionary, phrase: string): string[] {
  let found = [''];
  for (const word of phrase.split(' ')) {
    const options = [word, ...(find(dict, word)?.variants ?? []).map((variant) => likeTyped(word, variant))];
    found = found.flatMap((start) => options.map((option) => (start ? `${start} ${option}` : option))).slice(0, MAX_PHRASE_VARIANTS);
  }
  return found.filter((text) => text !== phrase);
}

const sameLetters = (a: string, b: string) => [...a].sort().join('') === [...b].sort().join('');

const withoutDoubles = (text: string) => text.replace(/(.)\1/gu, '$1');
/** The commonest slips first: swapped letters (recieve), then a doubled letter lost or added (adress). */
const likelihood = (typed: string, meant: string) => (sameLetters(typed, meant) ? 0 : withoutDoubles(typed) === withoutDoubles(meant) ? 1 : 2);

function spellingIdeas(dict: EnglishDictionary, word: string): string[] {
  if (word.length < MIN_SPELL_LENGTH || !/^[a-z']+$/u.test(word)) return [];
  // People rarely miss a first letter, and new words are often old ones with one in front: iphone, async.
  const close = [...slipsOf(word, LETTERS)].filter((text) => (text[0] === word[0] || sameLetters(text, word)) && dict.lookup(text)?.common);
  if (close.length > MAX_SUGGESTIONS) return [];
  return close.sort((a, b) => likelihood(word, a) - likelihood(word, b));
}

/**
 * Judges one English entry. It speaks up only where a slip is likely: a small word one letter from a common one, or a
 * name written small. New words, brands and names are simply not in the dictionary, which is not a warning. Phrases
 * are looked up whole and never taken apart, except to know their other spelling.
 */
export function validateEnglishEntry(dict: EnglishDictionary, text: string): Validation {
  const word = straight(stripClosingPunctuation(text));
  if (!word || /\d/u.test(word)) return UNCHECKED;
  const whole = find(dict, word);
  if (word.includes(' ')) {
    const variants = [...new Set([...(whole?.variants ?? []), ...phraseVariants(dict, word)])];
    return result(whole ? 'verified' : 'unchecked', variants.length ? { kind: 'variant', of: variants } : null);
  }
  if (whole) return result('verified', noteFor(word, whole));

  const owner = /^(.+?)'s?$/u.exec(word)?.[1];
  if (owner && find(dict, owner)) return result('verified');
  if (withoutMarks(word) !== word && find(dict, withoutMarks(word))) return result('verified');
  if (word.includes('-')) return result(word.split('-').every((part) => part !== '' && find(dict, part)) ? 'verified' : 'not_found');

  // Someone who wrote a capital wrote a name on purpose.
  if (word !== lower(word)) return result('not_found');
  // Only common names: a rare surname or abbreviation proves nothing about a small word.
  const named = [upperFirst(word), word.toLocaleUpperCase('en')].find((form) => dict.lookup(form)?.common);
  if (named) return issue('capitalization', [named]);
  const ideas = spellingIdeas(dict, word);
  return ideas.length ? issue('spelling', ideas) : result('not_found');
}

/** English has no articles, and the meaning says nothing about the spelling, so only the word itself is read. */
export const createEnglishValidator = (dict: EnglishDictionary): Validate => remembered((text) => validateEnglishEntry(dict, text));
