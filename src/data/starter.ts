import type { DailyGoal } from '../core/dailyGoal';
import { hasStarters, type StarterLanguage } from '../core/languages/capabilities';
import { fieldsFor, type WordDraft } from '../core/vocabulary';
import type { AppDatabase } from './db';
import { createCustomCollection, sameName } from './collections';
import { completeOnboarding } from './learningMeta';
import type { StarterEntry } from './starterSets/entry';
import type { Collection, LearningLanguage } from './types';
import { insertWord, wordTables } from './words';

export type StarterMeaningLanguage = 'en' | 'tr' | 'de';
export type StarterLevel = 'a1' | 'a2' | 'b1';
/** Each is its own optional list, in no required order. A1 is the one a beginner is offered. */
export const STARTER_LEVELS: readonly StarterLevel[] = ['a1', 'a2', 'b1'];

/** The words themselves load only when a set is added. They are part of the build, so this works offline too. */
const STARTERS: Record<StarterLanguage, Record<StarterLevel, () => Promise<readonly StarterEntry[]>>> = {
  de: {
    a1: async () => (await import('./starterSets/deA1')).GERMAN_A1,
    a2: async () => (await import('./starterSets/deA2')).GERMAN_A2,
    b1: async () => (await import('./starterSets/deB1')).GERMAN_B1,
  },
  en: {
    a1: async () => (await import('./starterSets/enA1')).ENGLISH_A1,
    a2: async () => (await import('./starterSets/enA2')).ENGLISH_A2,
    b1: async () => (await import('./starterSets/enB1')).ENGLISH_B1,
  },
};
export const loadStarter = (language: StarterLanguage, level: StarterLevel): Promise<readonly StarterEntry[]> => STARTERS[language][level]();

/** How many words each set has, known without loading it. tests/starter-sets.test.ts keeps them true. */
const SIZES: Record<StarterLanguage, Record<StarterLevel, number>> = { de: { a1: 448, a2: 388, b1: 370 }, en: { a1: 503, a2: 504, b1: 427 } };
/** The languages each set gives its meanings in: never the one being learned. */
export const STARTER_MEANING_LANGUAGES: Record<StarterLanguage, readonly StarterMeaningLanguage[]> = { de: ['tr', 'en'], en: ['tr', 'de'] };

export const starterSize = (language: StarterLanguage, level: StarterLevel = 'a1'): number => SIZES[language][level];

export interface StarterResult {
  collection: Collection;
  /** Words written now. */
  added: number;
  /** Words the learner already had. They join the collection as they are, meanings and history untouched. */
  linked: number;
}

function starterDraft(entry: StarterEntry, meanings: StarterMeaningLanguage): WordDraft {
  const texts = entry.meanings[meanings];
  // Never a word without its meaning: a set asked for in a language it does not have adds nothing at all.
  if (!texts) throw new Error(`The set has no ${meanings} meaning for ${entry.term}`);
  return { term: entry.term, article: entry.article, plural: entry.plural, meanings: [...texts] };
}

/**
 * Adds one set as an ordinary list of its workspace, all or none. Each word the learner already has (same identity)
 * only joins the list; it is never changed. Adding again, to a list of the same name, fills in what is missing and
 * duplicates nothing.
 */
export async function addStarterCollection(db: AppDatabase, language: StarterLanguage, name: string, meanings: StarterMeaningLanguage, now: number, level: StarterLevel = 'a1'): Promise<StarterResult> {
  return writeStarter(db, language, await loadStarter(language, level), name, meanings, now);
}

/** The words are loaded before any transaction starts: one that waits for anything else would close. */
function writeStarter(db: AppDatabase, language: StarterLanguage, entries: readonly StarterEntry[], name: string, meanings: StarterMeaningLanguage, now: number): Promise<StarterResult> {
  return db.transaction('rw', [db.collections, ...wordTables(db)], async () => {
    const alike = await db.collections.where('kind').equals('custom').filter((collection) => collection.language === language && sameName(collection.name, name)).toArray();
    const existing = alike.find((collection) => collection.name === name) ?? alike[0];
    const collection = existing ?? (await createCustomCollection(db, name, now, language));
    let added = 0;
    let linked = 0;
    for (const entry of entries) {
      const draft = starterDraft(entry, meanings);
      const { identityKey } = fieldsFor(draft, null);
      const holder = await db.words.where('[language+identityKey]').equals([language, identityKey]).first();
      let wordId: string;
      if (holder) {
        wordId = holder.id;
        linked++;
      } else {
        wordId = (await insertWord(db, draft, now, language)).id;
        added++;
      }
      if (!(await db.collectionMembers.get([collection.id, wordId]))) await db.collectionMembers.add({ collectionId: collection.id, wordId, addedAt: now });
    }
    return { collection, added, linked };
  });
}

/** Whether a collection is one of its workspace's sets, by any of the names an interface language gives it. */
export function isStarterCollection(collection: Pick<Collection, 'kind' | 'name'>, names: readonly string[]): boolean {
  return collection.kind === 'custom' && names.some((name) => sameName(name, collection.name));
}

/**
 * Finishes the first start and, when asked, adds the starter set, all or none: a learner who chose it never lands
 * in an empty app with the welcome gone.
 */
export async function completeOnboardingWith(db: AppDatabase, language: LearningLanguage, starter: { name: string; meanings: StarterMeaningLanguage } | null, now: number, goal?: DailyGoal): Promise<StarterResult | null> {
  const entries = starter && hasStarters(language) ? await loadStarter(language, 'a1') : null;
  return db.transaction('rw', [db.meta, db.collections, ...wordTables(db)], async () => {
    await completeOnboarding(db, language, now, goal);
    return starter && entries && hasStarters(language) ? writeStarter(db, language, entries, starter.name, starter.meanings, now) : null;
  });
}
