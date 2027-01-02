import type { Article } from '../identity';

/**
 * The language a learner studies. It is never the interface language: that is a setting of the app's own text,
 * and the two never decide each other. Each learning language is a workspace of its own. Its words, collections
 * and sources are never compared with, merged into or linked to another language's.
 *
 * other is one workspace for words of any language. The app never asks or guesses which, so nothing that belongs to
 * one language, from articles to recordings, exists there.
 */
export const LEARNING_LANGUAGES = ['de', 'en', 'other'] as const;
export type LearningLanguage = (typeof LEARNING_LANGUAGES)[number];

export const isLearningLanguage = (value: unknown): value is LearningLanguage => LEARNING_LANGUAGES.includes(value as LearningLanguage);

interface Capabilities {
  /** In the order they are offered. With them come plurals, article colors and the article track. None for most languages. */
  articles: readonly Article[];
  /** Words can be checked against a dictionary. */
  dictionary: boolean;
  /** Words can have recordings, and be asked by ear. */
  recordings: boolean;
  /** Vosli's own Essentials sets. */
  starters: boolean;
}

/** What a workspace offers beyond a learner's own words, each on its own. Ask this rather than naming languages. */
const CAPABILITIES = {
  de: { articles: ['der', 'die', 'das'], dictionary: true, recordings: true, starters: true },
  en: { articles: [], dictionary: true, recordings: true, starters: true },
  other: { articles: [], dictionary: false, recordings: false, starters: false },
} as const satisfies Record<LearningLanguage, Capabilities>;

type LanguageWith<K extends 'dictionary' | 'recordings' | 'starters'> = { [L in LearningLanguage]: (typeof CAPABILITIES)[L][K] extends true ? L : never }[LearningLanguage];
export type DictionaryLanguage = LanguageWith<'dictionary'>;
export type RecordingLanguage = LanguageWith<'recordings'>;
export type StarterLanguage = LanguageWith<'starters'>;

export const hasDictionary = (language: LearningLanguage): language is DictionaryLanguage => CAPABILITIES[language].dictionary;
export const hasRecordings = (language: LearningLanguage): language is RecordingLanguage => CAPABILITIES[language].recordings;
export const hasStarters = (language: LearningLanguage): language is StarterLanguage => CAPABILITIES[language].starters;
export const articlesOf = (language: LearningLanguage): readonly Article[] => CAPABILITIES[language].articles;
export const hasArticles = (language: LearningLanguage): boolean => articlesOf(language).length > 0;

/** Every article of any learning language, for reading a source before it is known what its rows become. */
export const ALL_ARTICLES: readonly Article[] = [...new Set(LEARNING_LANGUAGES.flatMap(articlesOf))];
