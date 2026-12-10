import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { identityKey } from '../src/core/identity';
import { validateEntry } from '../src/core/validation';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { createCustomGroup } from '../src/data/groups';
import { readLearningLanguage, readOnboarding } from '../src/data/learningMeta';
import { addStarterCollection, completeOnboardingWith, isStarterCollection, STARTER_SIZE } from '../src/data/starter';
import { A1_ESSENTIALS } from '../src/data/starterA1';
import { addWord } from '../src/data/words';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { inEveryLocale } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { realDictionary } from './support/dictionary';
import { T0, uniqueDbName } from './support/fixtures';

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

const members = (db: AppDatabase, groupId: string) => db.groupMembers.where('groupId').equals(groupId).toArray();

describe('A1 Essentials, the list itself', () => {
  it('is a beginner-sized set, each word once', () => {
    expect(A1_ESSENTIALS.length).toBeGreaterThanOrEqual(100);
    expect(A1_ESSENTIALS.length).toBeLessThanOrEqual(220);
    const keys = A1_ESSENTIALS.map((entry) => identityKey(entry.lemma, entry.article));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('gives every word English and Turkish meanings, and a plural only to nouns', () => {
    for (const entry of A1_ESSENTIALS) {
      expect(entry.en.length, entry.lemma).toBeGreaterThan(0);
      expect(entry.tr.length, entry.lemma).toBeGreaterThan(0);
      for (const text of [...entry.en, ...entry.tr]) expect(text.trim(), entry.lemma).toBe(text);
      if (entry.plural) expect(entry.article, entry.lemma).not.toBeNull();
    }
  });

  it('never gives two words the same meaning, so no practice answer is ambiguous', () => {
    for (const language of ['en', 'tr'] as const) {
      const seen = new Map<string, string>();
      for (const entry of A1_ESSENTIALS) {
        for (const meaning of entry[language]) {
          const key = meaning.toLocaleLowerCase(language);
          expect(seen.get(key), `${language} "${meaning}": ${seen.get(key)} and ${entry.lemma}`).toBeUndefined();
          seen.set(key, entry.lemma);
        }
      }
    }
  });

  it('writes no meaning with a typographic apostrophe, which a learner could not type', () => {
    for (const entry of A1_ESSENTIALS) for (const meaning of [...entry.en, ...entry.tr]) expect(meaning, entry.lemma).not.toMatch(/[‘’]/u);
  });

  it('passes the dictionary check with no warning, so Smart Review holds none of it back', () => {
    const dictionary = realDictionary();
    for (const entry of A1_ESSENTIALS) {
      for (const meanings of [entry.en, entry.tr]) {
        const validation = validateEntry(dictionary, entry.lemma, entry.article ?? '', meanings.join(', '));
        expect(validation.issues, `${entry.article ?? ''} ${entry.lemma}`).toEqual([]);
        expect(validation.status, `${entry.article ?? ''} ${entry.lemma}`).not.toBe('not_found');
      }
    }
  });

  it('is called A1 Essentials in every interface language', () => {
    expect(new Set(inEveryLocale((strings) => strings.starter.name))).toEqual(new Set(['A1 Essentials']));
    expect([de, en, tr].map((strings) => strings.starter.name)).toEqual(['A1 Essentials', 'A1 Essentials', 'A1 Essentials']);
  });
});

describe('adding A1 Essentials', () => {
  it('makes one ordinary list of new words with the chosen meanings and no history', async () => {
    const db = await fresh();
    const { group, added, linked } = await addStarterCollection(db, en.starter.name, 'en', T0);
    expect(group).toMatchObject({ kind: 'custom', language: 'de', name: 'A1 Essentials', sourceId: null });
    expect({ added, linked }).toEqual({ added: STARTER_SIZE, linked: 0 });
    expect(await members(db, group.id)).toHaveLength(STARTER_SIZE);
    const apple = await db.words.where('[language+identityKey]').equals(['de', 'Apfel|der']).first();
    expect(apple).toMatchObject({ lemma: 'Apfel', article: 'der', plural: 'Äpfel', pos: 'noun', meanings: [{ text: 'apple', note: null }], language: 'de' });
    expect(await db.cards.count()).toBe(0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('uses Turkish meanings when asked', async () => {
    const db = await fresh();
    await addStarterCollection(db, tr.starter.name, 'tr', T0);
    const woman = await db.words.where('[language+identityKey]').equals(['de', 'Frau|die']).first();
    expect(woman?.meanings.map((meaning) => meaning.text)).toEqual(['kadın', 'eş']);
  });

  it('links a word the learner already has, and never changes it', async () => {
    const db = await fresh();
    const saved = await addWord(db, { lemma: 'Apfel', article: 'der', meanings: ['my own meaning'], plural: null }, null, [], T0, 'de');
    if (saved.kind !== 'saved') throw new Error('expected a save');
    const before = await db.words.get(saved.word.id);
    const { group, added, linked } = await addStarterCollection(db, en.starter.name, 'en', T0 + 1);
    expect({ added, linked }).toEqual({ added: STARTER_SIZE - 1, linked: 1 });
    expect(await db.words.get(saved.word.id)).toEqual(before);
    expect((await members(db, group.id)).some((member) => member.wordId === saved.word.id)).toBe(true);
  });

  it('adding again fills the same list and duplicates nothing', async () => {
    const db = await fresh();
    const first = await addStarterCollection(db, en.starter.name, 'en', T0);
    const second = await addStarterCollection(db, en.starter.name, 'tr', T0 + 1);
    expect(second.group.id).toBe(first.group.id);
    expect({ added: second.added, linked: second.linked }).toEqual({ added: 0, linked: STARTER_SIZE });
    expect(await db.words.count()).toBe(STARTER_SIZE);
    expect(await db.groups.count()).toBe(1);
    expect(await members(db, first.group.id)).toHaveLength(STARTER_SIZE);
  });

  it('leaves the English workspace alone, even with a list of the same name there', async () => {
    const db = await fresh();
    const english = await createCustomGroup(db, en.starter.name, T0, 'en');
    const { group } = await addStarterCollection(db, en.starter.name, 'en', T0);
    expect(group.id).not.toBe(english.id);
    expect(await db.words.where('language').equals('en').count()).toBe(0);
    expect(await members(db, english.id)).toHaveLength(0);
  });

  it('recognizes the list by any of its names, in the German workspace only', () => {
    const names = [de.starter.name, en.starter.name, tr.starter.name];
    expect(isStarterCollection({ kind: 'custom', language: 'de', name: ' a1 essentials ' }, names)).toBe(true);
    expect(isStarterCollection({ kind: 'custom', language: 'de', name: tr.starter.name }, names)).toBe(true);
    expect(isStarterCollection({ kind: 'custom', language: 'en', name: en.starter.name }, names)).toBe(false);
    expect(isStarterCollection({ kind: 'pdf', language: 'de', name: en.starter.name }, names)).toBe(false);
    expect(isStarterCollection({ kind: 'custom', language: 'de', name: 'My words' }, names)).toBe(false);
  });
});

describe('finishing the first start', () => {
  it('saves the choice and the starter set together', async () => {
    const db = await fresh();
    const result = await completeOnboardingWith(db, 'de', { name: en.starter.name, meanings: 'en' }, T0);
    expect(result?.added).toBe(STARTER_SIZE);
    expect(await readOnboarding(db)).toEqual({ via: 'welcome', at: T0 });
    expect(await readLearningLanguage(db)).toBe('de');
  });

  it('adds nothing without the starter set, or for another learning language', async () => {
    const db = await fresh();
    expect(await completeOnboardingWith(db, 'en', { name: en.starter.name, meanings: 'en' }, T0)).toBeNull();
    expect(await readLearningLanguage(db)).toBe('en');
    expect(await db.words.count()).toBe(0);
    const other = await fresh();
    expect(await completeOnboardingWith(other, 'de', null, T0)).toBeNull();
    expect(await other.words.count()).toBe(0);
    expect(await readOnboarding(other)).toEqual({ via: 'welcome', at: T0 });
  });

  it('saves neither when the starter set cannot be written', async () => {
    const db = await fresh();
    // A name no list may have makes the collection fail after the choice was written in the same transaction.
    await expect(completeOnboardingWith(db, 'de', { name: '   ', meanings: 'en' }, T0)).rejects.toBeTruthy();
    expect(await readOnboarding(db)).toBeNull();
    expect(await db.words.count()).toBe(0);
  });
});
