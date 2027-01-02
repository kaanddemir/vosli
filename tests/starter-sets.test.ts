import { describe, expect, it } from 'vitest';
import { identityKey } from '../src/core/identity';
import { createEnglishValidator } from '../src/core/languages/en/validation';
import { createChoicePool, testKindsFor, type ChoiceWord } from '../src/core/practice/choices';
import { evaluateAnswer, type AnswerWord } from '../src/core/practice/answers';
import { validateEntry } from '../src/core/languages/de/validation';
import { fieldsFor } from '../src/core/vocabulary';
import { loadStarter, STARTER_LEVELS, STARTER_MEANING_LANGUAGES, starterSize, type StarterMeaningLanguage } from '../src/data/starter';
import type { StarterEntry } from '../src/data/starterSets/entry';
import { realDictionary, realEnglishDictionary } from './support/dictionary';

/** The six Essentials lists themselves. Each check runs over every set, and sharing is checked across a language's levels. */
const LANGUAGES = ['de', 'en'] as const;
const SETS = Object.fromEntries(
  await Promise.all(LANGUAGES.map(async (language) => [language, await Promise.all(STARTER_LEVELS.map((level) => loadStarter(language, level)))])),
) as Record<(typeof LANGUAGES)[number], (readonly StarterEntry[])[]>;
const withoutNote = (text: string) => text.replace(/\([^)]*\)/gu, '').trim();

describe.each(LANGUAGES)('the %s Essentials', (language) => {
  const all = SETS[language].flat();
  const saved = (meanings: StarterMeaningLanguage): (AnswerWord & ChoiceWord)[] =>
    all.map((entry) => {
      const texts = [...entry.meanings[meanings]!];
      const { pos } = fieldsFor({ term: entry.term, article: entry.article, plural: entry.plural, meanings: texts }, null);
      return { id: identityKey(entry.term, entry.article), language, term: entry.term, article: entry.article, pos, meanings: texts };
    });

  it('have the sizes the app shows before loading them', () => {
    expect(SETS[language].map((set) => set.length)).toEqual(STARTER_LEVELS.map((level) => starterSize(language, level)));
  });

  it('hold every word once, across all levels', () => {
    const keys = all.map((entry) => identityKey(entry.term, entry.article));
    expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([]);
  });

  it('give every word clean, typeable meanings in the right languages', () => {
    for (const entry of all) {
      expect(Object.keys(entry.meanings).sort(), entry.term).toEqual([...STARTER_MEANING_LANGUAGES[language]].sort());
      for (const [code, texts] of Object.entries(entry.meanings)) {
        expect(texts.length, entry.term).toBeGreaterThan(0);
        expect(new Set(texts).size, entry.term).toBe(texts.length);
        for (const text of texts) {
          expect(text.trim(), entry.term).toBe(text);
          expect(text, entry.term).not.toMatch(/[‘’,;/]/u);
          if (code === 'tr') expect(text, entry.term).not.toMatch(/[äßÄ]/u);
          if (code === 'de') expect(text, entry.term).not.toMatch(/[çğıİşÇĞŞ]/u);
        }
      }
      if (language === 'en') expect(entry, entry.term).toMatchObject({ article: null, plural: null });
      if (entry.plural) expect(entry.article, entry.term).not.toBeNull();
    }
  });

  it('let two words share a meaning only where a note tells all but one of them apart', () => {
    for (const code of STARTER_MEANING_LANGUAGES[language]) {
      const holders = new Map<string, { term: string; text: string }[]>();
      for (const entry of all) {
        for (const text of entry.meanings[code]!) {
          const key = withoutNote(text).toLocaleLowerCase(code);
          holders.set(key, [...(holders.get(key) ?? []), { term: entry.term, text }]);
        }
      }
      for (const [key, sharing] of holders) {
        if (new Set(sharing.map(({ term }) => term)).size === 1) continue;
        const label = `${code} "${key}": ${sharing.map(({ term, text }) => `${term}=${text}`).join(', ')}`;
        expect(sharing.filter(({ text }) => !text.includes('(')).length, label).toBeLessThanOrEqual(1);
        expect(new Set(sharing.map(({ text }) => text.toLocaleLowerCase(code))).size, label).toBe(sharing.length);
      }
    }
  });

  it('are accepted as answers both ways, with or without the note, beside every other word', { timeout: 30_000 }, () => {
    for (const code of STARTER_MEANING_LANGUAGES[language]) {
      const library = saved(code);
      for (const word of library) {
        const typed = word.article ? `${word.article} ${word.term}` : word.term;
        expect(evaluateAnswer(word, 'to_word', typed, { library }).result, word.term).toBe('correct');
        for (const text of word.meanings) {
          for (const answer of [text, withoutNote(text)]) expect(evaluateAnswer(word, 'to_meaning', answer, { library }).result, `${word.term}: ${answer}`).toBe('correct');
        }
      }
    }
  });

  it('can be asked in a test both ways', () => {
    for (const code of STARTER_MEANING_LANGUAGES[language]) {
      const words = saved(code);
      const pool = createChoicePool(words);
      for (const word of words) expect(testKindsFor(pool, word, 'mixed'), `${code} ${word.term}`).toEqual(expect.arrayContaining(['to_meaning', 'to_word']));
    }
  });
});

it('pass the German dictionary check with no warning, with plurals the dictionary knows', () => {
  const dictionary = realDictionary();
  for (const entry of SETS.de.flat()) {
    const label = `${entry.article ?? ''} ${entry.term}`;
    for (const texts of Object.values(entry.meanings)) {
      const validation = validateEntry(dictionary, entry.term, entry.article ?? '', texts.join(', '));
      expect(validation.issues, label).toEqual([]);
      expect(validation.status, label).not.toBe('not_found');
    }
    // Nouns made from adjectives take the ending they have after "die": the dictionary lists it as a form, not as a plural.
    if (!entry.plural || ['Erwachsene', 'Bekannte', 'Verwandte'].includes(entry.term)) continue;
    expect(dictionary.pluralOf(entry.plural).includes(entry.term) || (dictionary.lookup(entry.term)?.samePlural && entry.plural === entry.term), `${label}, ${entry.plural}`).toBe(true);
  }
});

it('pass the English dictionary check with no warning', () => {
  const validate = createEnglishValidator(realEnglishDictionary());
  for (const { term } of SETS.en.flat()) {
    const { status, issues } = validate(term, '', '');
    expect(issues, term).toEqual([]);
    // A phrase is not looked up; each single word must be known.
    if (!term.includes(' ')) expect(status, term).toBe('verified');
  }
});
