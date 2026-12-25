import { describe, expect, it } from 'vitest';
import { identityKey } from '../src/core/identity';
import { createEnglishValidator } from '../src/core/englishValidation';
import { createChoicePool, testKindsFor, type ChoiceWord } from '../src/core/practice/choices';
import { evaluateAnswer, type AnswerWord } from '../src/core/practice/answers';
import { validateEntry } from '../src/core/validation';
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
      const { pos } = fieldsFor({ lemma: entry.lemma, article: entry.article, plural: entry.plural, meanings: texts }, null);
      return { id: identityKey(entry.lemma, entry.article), language, lemma: entry.lemma, article: entry.article, pos, meanings: texts.map((text) => ({ text })) };
    });

  it('have the sizes the app shows before loading them', () => {
    expect(SETS[language].map((set) => set.length)).toEqual(STARTER_LEVELS.map((level) => starterSize(language, level)));
  });

  it('hold every word once, across all levels', () => {
    const keys = all.map((entry) => identityKey(entry.lemma, entry.article));
    expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([]);
  });

  it('give every word clean, typeable meanings in the right languages', () => {
    for (const entry of all) {
      expect(Object.keys(entry.meanings).sort(), entry.lemma).toEqual([...STARTER_MEANING_LANGUAGES[language]].sort());
      for (const [code, texts] of Object.entries(entry.meanings)) {
        expect(texts.length, entry.lemma).toBeGreaterThan(0);
        expect(new Set(texts).size, entry.lemma).toBe(texts.length);
        for (const text of texts) {
          expect(text.trim(), entry.lemma).toBe(text);
          expect(text, entry.lemma).not.toMatch(/[‘’,;/]/u);
          if (code === 'tr') expect(text, entry.lemma).not.toMatch(/[äßÄ]/u);
          if (code === 'de') expect(text, entry.lemma).not.toMatch(/[çğıİşÇĞŞ]/u);
        }
      }
      if (language === 'en') expect(entry, entry.lemma).toMatchObject({ article: null, plural: null });
      if (entry.plural) expect(entry.article, entry.lemma).not.toBeNull();
    }
  });

  it('let two words share a meaning only where a note tells all but one of them apart', () => {
    for (const code of STARTER_MEANING_LANGUAGES[language]) {
      const holders = new Map<string, { lemma: string; text: string }[]>();
      for (const entry of all) {
        for (const text of entry.meanings[code]!) {
          const key = withoutNote(text).toLocaleLowerCase(code);
          holders.set(key, [...(holders.get(key) ?? []), { lemma: entry.lemma, text }]);
        }
      }
      for (const [key, sharing] of holders) {
        if (new Set(sharing.map(({ lemma }) => lemma)).size === 1) continue;
        const label = `${code} "${key}": ${sharing.map(({ lemma, text }) => `${lemma}=${text}`).join(', ')}`;
        expect(sharing.filter(({ text }) => !text.includes('(')).length, label).toBeLessThanOrEqual(1);
        expect(new Set(sharing.map(({ text }) => text.toLocaleLowerCase(code))).size, label).toBe(sharing.length);
      }
    }
  });

  it('are accepted as answers both ways, with or without the note, beside every other word', () => {
    for (const code of STARTER_MEANING_LANGUAGES[language]) {
      const library = saved(code);
      for (const word of library) {
        const typed = word.article ? `${word.article} ${word.lemma}` : word.lemma;
        expect(evaluateAnswer(word, 'tr_de', typed, { library }).result, word.lemma).toBe('correct');
        for (const { text } of word.meanings) {
          for (const answer of [text, withoutNote(text)]) expect(evaluateAnswer(word, 'de_tr', answer, { library }).result, `${word.lemma}: ${answer}`).toBe('correct');
        }
      }
    }
  });

  it('can be asked in a test both ways', () => {
    for (const code of STARTER_MEANING_LANGUAGES[language]) {
      const words = saved(code);
      const pool = createChoicePool(words);
      for (const word of words) expect(testKindsFor(pool, word, 'mixed'), `${code} ${word.lemma}`).toEqual(expect.arrayContaining(['de_tr', 'tr_de']));
    }
  });
});

it('pass the German dictionary check with no warning, with plurals the dictionary knows', () => {
  const dictionary = realDictionary();
  for (const entry of SETS.de.flat()) {
    const label = `${entry.article ?? ''} ${entry.lemma}`;
    for (const texts of Object.values(entry.meanings)) {
      const validation = validateEntry(dictionary, entry.lemma, entry.article ?? '', texts.join(', '));
      expect(validation.issues, label).toEqual([]);
      expect(validation.status, label).not.toBe('not_found');
    }
    // Nouns made from adjectives take the ending they have after "die": the dictionary lists it as a form, not as a plural.
    if (!entry.plural || ['Erwachsene', 'Bekannte', 'Verwandte'].includes(entry.lemma)) continue;
    expect(dictionary.pluralOf(entry.plural).includes(entry.lemma) || (dictionary.lookup(entry.lemma)?.samePlural && entry.plural === entry.lemma), `${label}, ${entry.plural}`).toBe(true);
  }
});

it('pass the English dictionary check with no warning', () => {
  const validate = createEnglishValidator(realEnglishDictionary());
  for (const { lemma } of SETS.en.flat()) {
    const { status, issues } = validate(lemma, '', '');
    expect(issues, lemma).toEqual([]);
    // A phrase is not looked up; each single word must be known.
    if (!lemma.includes(' ')) expect(status, lemma).toBe('verified');
  }
});
