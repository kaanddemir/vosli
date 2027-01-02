import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateAnswer, meaningKeysOf, type AnswerWord } from '../src/core/practice/answers';
import { exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { createCustomCollection } from '../src/data/collections';
import { readLearningLanguage, readOnboarding } from '../src/data/learningMeta';
import { addStarterCollection, completeOnboardingWith, isStarterCollection, loadStarter, STARTER_LEVELS, STARTER_MEANING_LANGUAGES, starterSize } from '../src/data/starter';
import { addWord } from '../src/data/words';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { starterMeaningsFor } from '../src/ui/components/StarterDialog';
import { T0, uniqueDbName } from './support/fixtures';

const STARTER_SIZE = starterSize('de');

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

const members = (db: AppDatabase, collectionId: string) => db.collectionMembers.where('collectionId').equals(collectionId).toArray();

it('are called the same in every interface language', () => {
  expect([de, en, tr].map((strings) => strings.starter.names)).toEqual(Array(3).fill({ a1: 'A1 Essentials', a2: 'A2 Essentials', b1: 'B1 Essentials' }));
});

it('open on the interface language where the set has it, and otherwise leave the choice open', () => {
  expect((['en', 'tr', 'de'] as const).map((locale) => starterMeaningsFor('en', locale))).toEqual([null, 'tr', 'de']);
  expect((['en', 'tr', 'de'] as const).map((locale) => starterMeaningsFor('de', locale))).toEqual(['en', 'tr', null]);
  expect(STARTER_MEANING_LANGUAGES).toEqual({ de: ['tr', 'en'], en: ['tr', 'de'] });
});

it('never marks a word wrong for a meaning it shares, and says which word was asked', async () => {
  const library: AnswerWord[] = (await loadStarter('en', 'a1')).map(({ term, meanings }) => ({ id: term, language: 'en', term, article: null, meanings: meanings.tr! }));
  const he = library.find((word) => word.term === 'he')!;
  expect(evaluateAnswer(he, 'to_meaning', 'o', { library }).result).toBe('correct');
  expect(evaluateAnswer(he, 'to_word', 'she', { library })).toMatchObject({ result: 'also_valid', correct: true, other: { term: 'she' } });
  const [first, second] = ['he', 'she'].map((term) => meaningKeysOf(library.find((word) => word.term === term)!));
  expect([...first!].some((key) => second!.has(key))).toBe(true);
});

it('accepts every meaning in every language it comes in, in lower case, with a capital and in capitals', async () => {
  // Capitals turn ß into SS, which is another spelling rather than another case, so those words are left out there.
  const refused: string[] = [];
  for (const language of ['de', 'en'] as const) {
    for (const level of STARTER_LEVELS) {
      for (const { term, article, meanings } of await loadStarter(language, level)) {
        for (const locale of STARTER_MEANING_LANGUAGES[language]) {
          for (const text of meanings[locale]!) {
            const word: AnswerWord = { id: term, language, term, article: article ?? null, meanings: [text] };
            const typed = [text, text.toLocaleLowerCase(locale), text.charAt(0).toLocaleUpperCase(locale) + text.slice(1), ...(/ß/u.test(text) ? [] : [text.toLocaleUpperCase(locale)])];
            for (const answer of typed) if (!evaluateAnswer(word, 'to_meaning', answer, { library: [word] }).correct) refused.push(`${language} ${locale} ${term}: ${answer}`);
          }
        }
      }
    }
  }
  expect(refused).toEqual([]);
});

describe('the three levels', () => {
  it('are three ordinary lists, chosen in any order, with nothing in two of them', async () => {
    for (const language of ['de', 'en'] as const) {
      const db = await fresh();
      for (const level of ['b1', 'a1', 'a2'] as const) {
        const result = await addStarterCollection(db, language, en.starter.names[level], 'tr', T0, level);
        expect(result).toMatchObject({ added: starterSize(language, level), linked: 0, collection: { kind: 'custom', name: en.starter.names[level] } });
      }
      expect(await db.words.count()).toBe(STARTER_LEVELS.reduce((sum, level) => sum + starterSize(language, level), 0));
      expect(await db.cards.count()).toBe(0);
    }
  });

  it('leave an A1 Essentials from before exactly as it is, words, meanings, schedule and all', async () => {
    const db = await fresh();
    // As an earlier version added it: other words, and a meaning since corrected.
    const old = await createCustomCollection(db, 'A1 Essentials', T0, 'de');
    for (const draft of [{ term: 'Hunger', article: 'der' as const, meanings: ['hunger'], plural: null }, { term: 'Bier', article: 'das' as const, meanings: ['my beer'], plural: null }]) await addWord(db, draft, null, [old.id], T0, 'de');
    const words = await db.words.toArray();
    const linked = await members(db, old.id);
    const { added, linked: joined } = await addStarterCollection(db, 'de', 'A2 Essentials', 'en', T0 + 1, 'a2');
    expect({ added, joined }).toEqual({ added: starterSize('de', 'a2') - 1, joined: 1 });
    expect(await db.words.bulkGet(words.map(({ id }) => id))).toEqual(words);
    expect(await members(db, old.id)).toEqual(linked);
    expect(isStarterCollection(old, ['A1 Essentials'])).toBe(true);
  });

  it('come back from a backup as they were', async () => {
    const db = await fresh();
    await addStarterCollection(db, 'de', 'B1 Essentials', 'en', T0, 'b1');
    const parsed = parseBackup(await exportBackupText(db, T0 + 1));
    if (!parsed.ok) throw new Error('expected a valid backup');
    const other = await fresh();
    await restoreBackup(other, parsed.backup);
    expect(await other.words.orderBy('id').toArray()).toEqual(await db.words.orderBy('id').toArray());
    expect(await other.collectionMembers.count()).toBe(starterSize('de', 'b1'));
  });
});

describe('adding A1 Essentials for English', () => {
  it('makes one ordinary English list, and leaves German words of the same spelling alone', async () => {
    const db = await fresh();
    const german = await addStarterCollection(db, 'de', en.starter.names.a1, 'en', T0);
    const before = await db.words.where('language').equals('de').toArray();
    const english = await addStarterCollection(db, 'en', en.starter.names.a1, 'de', T0 + 1);
    expect(english.collection).toMatchObject({ kind: 'custom', language: 'en', name: 'A1 Essentials' });
    expect(english.collection.id).not.toBe(german.collection.id);
    expect({ added: english.added, linked: english.linked }).toEqual({ added: starterSize('en'), linked: 0 });
    expect(await members(db, english.collection.id)).toHaveLength(starterSize('en'));
    expect(await members(db, german.collection.id)).toHaveLength(STARTER_SIZE);
    expect(await db.words.where('language').equals('de').toArray()).toEqual(before);
    const he = await db.words.where('language').equals('en').filter((word) => word.term === 'he').first();
    expect(he).toMatchObject({ article: null, plural: null, meanings: ['er'] });
    expect(await db.cards.count()).toBe(0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('keeps notes with their meaning, and keeps a word the learner already has', async () => {
    const db = await fresh();
    const mine = await addWord(db, { term: 'apple', article: null, meanings: ['benim elmam'], plural: null }, null, [], T0, 'en');
    if (mine.kind !== 'saved') throw new Error('expected a save');
    const result = await addStarterCollection(db, 'en', en.starter.names.a1, 'tr', T0 + 1);
    expect({ added: result.added, linked: result.linked }).toEqual({ added: starterSize('en') - 1, linked: 1 });
    expect((await db.words.get(mine.word.id))?.meanings).toEqual(['benim elmam']);
    const she = await db.words.filter((word) => word.term === 'she').first();
    expect(she?.meanings).toEqual(['o (kadın)']);
  });

  it('adds nothing at all in a language it has no meanings for', async () => {
    const db = await fresh();
    await expect(addStarterCollection(db, 'en', en.starter.names.a1, 'en', T0)).rejects.toBeTruthy();
    expect(await db.words.count()).toBe(0);
    expect(await db.collections.count()).toBe(0);
  });
});

describe('adding A1 Essentials', () => {
  it('makes one ordinary list of new words with the chosen meanings and no history', async () => {
    const db = await fresh();
    const { collection, added, linked } = await addStarterCollection(db, 'de', en.starter.names.a1, 'en', T0);
    expect(collection).toMatchObject({ kind: 'custom', name: 'A1 Essentials', sourceId: null });
    expect({ added, linked }).toEqual({ added: STARTER_SIZE, linked: 0 });
    expect(await members(db, collection.id)).toHaveLength(STARTER_SIZE);
    const apple = await db.words.where('[language+identityKey]').equals(['de', 'Apfel|der']).first();
    expect(apple).toMatchObject({ term: 'Apfel', article: 'der', plural: 'Äpfel', pos: 'noun', meanings: ['apple'], language: 'de' });
    expect(await db.cards.count()).toBe(0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('uses Turkish meanings when asked', async () => {
    const db = await fresh();
    await addStarterCollection(db, 'de', tr.starter.names.a1, 'tr', T0);
    const woman = await db.words.where('[language+identityKey]').equals(['de', 'Frau|die']).first();
    expect(woman?.meanings).toEqual(['kadın', 'eş']);
  });

  it('links a word the learner already has, and never changes it', async () => {
    const db = await fresh();
    const saved = await addWord(db, { term: 'Apfel', article: 'der', meanings: ['my own meaning'], plural: null }, null, [], T0, 'de');
    if (saved.kind !== 'saved') throw new Error('expected a save');
    const before = await db.words.get(saved.word.id);
    const { collection, added, linked } = await addStarterCollection(db, 'de', en.starter.names.a1, 'en', T0 + 1);
    expect({ added, linked }).toEqual({ added: STARTER_SIZE - 1, linked: 1 });
    expect(await db.words.get(saved.word.id)).toEqual(before);
    expect((await members(db, collection.id)).some((member) => member.wordId === saved.word.id)).toBe(true);
  });

  it('adding again fills the same list and duplicates nothing', async () => {
    const db = await fresh();
    const first = await addStarterCollection(db, 'de', en.starter.names.a1, 'en', T0);
    const second = await addStarterCollection(db, 'de', en.starter.names.a1, 'tr', T0 + 1);
    expect(second.collection.id).toBe(first.collection.id);
    expect({ added: second.added, linked: second.linked }).toEqual({ added: 0, linked: STARTER_SIZE });
    expect(await db.words.count()).toBe(STARTER_SIZE);
    expect(await db.collections.count()).toBe(1);
    expect(await members(db, first.collection.id)).toHaveLength(STARTER_SIZE);
  });

  it('leaves the English workspace alone, even with a list of the same name there', async () => {
    const db = await fresh();
    const english = await createCustomCollection(db, en.starter.names.a1, T0, 'en');
    const { collection } = await addStarterCollection(db, 'de', en.starter.names.a1, 'en', T0);
    expect(collection.id).not.toBe(english.id);
    expect(await db.words.where('language').equals('en').count()).toBe(0);
    expect(await members(db, english.id)).toHaveLength(0);
  });

  it('recognizes the list by any of its names, and never an imported file', () => {
    const names = [de.starter.names.a1, en.starter.names.a1, tr.starter.names.a1];
    expect(isStarterCollection({ kind: 'custom', name: ' a1 essentials ' }, names)).toBe(true);
    expect(isStarterCollection({ kind: 'custom', name: tr.starter.names.a1 }, names)).toBe(true);
    expect(isStarterCollection({ kind: 'pdf', name: en.starter.names.a1 }, names)).toBe(false);
    expect(isStarterCollection({ kind: 'custom', name: 'My words' }, names)).toBe(false);
  });
});

describe('finishing the first start', () => {
  it('saves the choice and the starter set together', async () => {
    const db = await fresh();
    const result = await completeOnboardingWith(db, 'de', { name: en.starter.names.a1, meanings: 'en' }, T0);
    expect(result?.added).toBe(STARTER_SIZE);
    expect(await readOnboarding(db)).toEqual({ via: 'welcome', at: T0 });
    expect(await readLearningLanguage(db)).toBe('de');
  });

  it('adds the English set for an English learner, and nothing German', async () => {
    const db = await fresh();
    const result = await completeOnboardingWith(db, 'en', { name: en.starter.names.a1, meanings: 'tr' }, T0);
    expect(result?.added).toBe(starterSize('en'));
    expect(await readLearningLanguage(db)).toBe('en');
    expect(await db.words.where('language').equals('de').count()).toBe(0);
  });

  it('adds nothing without the starter set', async () => {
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
