/**
 * The language a learner studies. It is never the interface language: that is a setting of the app's own text,
 * and the two never decide each other. Each learning language is a workspace of its own. Its words, collections
 * and sources are never compared with, merged into or linked to another language's.
 *
 * other is one workspace for words of any language. The app never asks or guesses which, so nothing that belongs to
 * one language, from articles to recordings, exists there.
 */
export type LearningLanguage = 'de' | 'en' | 'other';

/** The languages the app ships data for: a dictionary, recordings and a starter set. */
export type ResourceLanguage = Exclude<LearningLanguage, 'other'>;

export const LEARNING_LANGUAGES: readonly LearningLanguage[] = ['de', 'en', 'other'];

export const isLearningLanguage = (value: unknown): value is LearningLanguage => LEARNING_LANGUAGES.includes(value as LearningLanguage);

/** What a workspace offers beyond a learner's own words. Ask this rather than naming languages. */
const FEATURES: Readonly<Record<LearningLanguage, { articles: boolean; resources: boolean }>> = {
  de: { articles: true, resources: true },
  en: { articles: false, resources: true },
  other: { articles: false, resources: false },
};

/** der, die and das, with everything that hangs on them: plurals, article colors, the article track. */
export const hasArticles = (language: LearningLanguage): boolean => FEATURES[language].articles;
/** Dictionary checks, recordings and A1 Essentials. */
export const hasResources = (language: LearningLanguage): language is ResourceLanguage => FEATURES[language].resources;
