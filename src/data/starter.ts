import { normalizeText } from '../core/identity';
import { fieldsFor, type WordDraft } from '../core/vocabulary';
import type { AppDatabase } from './db';
import { createCustomGroup } from './groups';
import { completeOnboarding } from './learningMeta';
import { A1_ESSENTIALS, type StarterEntry, type StarterMeaningLanguage } from './starterA1';
import type { Group, LearningLanguage } from './types';
import { insertWord, wordTables } from './words';

/** The starter set is German: no other learning language has one. */
export const STARTER_LANGUAGE: LearningLanguage = 'de';
export const STARTER_SIZE = A1_ESSENTIALS.length;

export interface StarterResult {
  group: Group;
  /** Words written now. */
  added: number;
  /** Words the learner already had. They join the collection as they are, meanings and history untouched. */
  linked: number;
}

const nameKey = (name: string) => normalizeText(name).toLocaleLowerCase('tr');

export const starterDraft = (entry: StarterEntry, meanings: StarterMeaningLanguage): WordDraft => ({ lemma: entry.lemma, article: entry.article, plural: entry.plural, meanings: [...entry[meanings]] });

/**
 * Adds A1 Essentials as an ordinary list, all or none, inside the caller's transaction when there is one. Each
 * word the learner already has (same identity) only joins the list; it is never changed. Adding again, to a list
 * of the same name, fills in what is missing and duplicates nothing.
 */
export async function addStarterCollection(db: AppDatabase, name: string, meanings: StarterMeaningLanguage, now: number): Promise<StarterResult> {
  const language = STARTER_LANGUAGE;
  return db.transaction('rw', [db.groups, ...wordTables(db)], async () => {
    const existing = await db.groups.where('kind').equals('custom').filter((group) => group.language === language && nameKey(group.name) === nameKey(name)).first();
    const group = existing ?? (await createCustomGroup(db, name, now, language));
    let added = 0;
    let linked = 0;
    for (const entry of A1_ESSENTIALS) {
      const draft = starterDraft(entry, meanings);
      const { identityKey } = fieldsFor(draft, null);
      const holder = await db.words.where('[language+identityKey]').equals([language, identityKey]).first();
      let wordId: string;
      if (holder && holder.deletedAt === null) {
        wordId = holder.id;
        linked++;
      } else {
        wordId = (await insertWord(db, draft, now, language)).id;
        added++;
      }
      if (!(await db.groupMembers.get([group.id, wordId]))) await db.groupMembers.add({ groupId: group.id, wordId, addedAt: now, importRowId: null });
    }
    return { group, added, linked };
  });
}

/** Whether a collection is A1 Essentials, by any of the names an interface language gives it. */
export function isStarterCollection(group: Pick<Group, 'kind' | 'language' | 'name'>, names: readonly string[]): boolean {
  return group.kind === 'custom' && group.language === STARTER_LANGUAGE && names.some((name) => nameKey(name) === nameKey(group.name));
}

/**
 * Finishes the first start and, when asked, adds the starter set, all or none: a learner who chose it never lands
 * in an empty app with the welcome gone.
 */
export async function completeOnboardingWith(db: AppDatabase, language: LearningLanguage, starter: { name: string; meanings: StarterMeaningLanguage } | null, now: number): Promise<StarterResult | null> {
  return db.transaction('rw', [db.meta, db.groups, ...wordTables(db)], async () => {
    await completeOnboarding(db, language, now);
    return starter && language === STARTER_LANGUAGE ? addStarterCollection(db, starter.name, starter.meanings, now) : null;
  });
}
