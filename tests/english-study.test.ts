import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Article } from '../src/core/identity';
import type { LearningLanguage } from '../src/core/languages/capabilities';
import { evaluateAnswer, isAccepted, type AnswerWord, type QuestionKind } from '../src/core/practice/answers';
import { buildQuestion, createChoicePool, testKindsFor, type ChoiceWord } from '../src/core/practice/choices';
import { createEnglishValidator } from '../src/core/languages/en/validation';
import { tracksFor } from '../src/core/practice/selection';
import { blankDraft, draftsFor } from '../src/core/importReview';
import { affectedTracks } from '../src/core/scheduling/invalidation';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { loadPracticeData, variantsOf } from '../src/data/practice';
import { getWord, getCollectionWithWords } from '../src/data/repository';
import { parseStudyChoice, readSavedSession, readStudyChoice, saveSession, saveStudyChoice } from '../src/ui/practiceStorage';
import { realEnglishDictionary } from './support/dictionary';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const word = (id: string, term: string, meanings: string[], language: LearningLanguage = 'en', article: Article | null = null): ChoiceWord => ({
  id,
  language,
  term,
  article,
  pos: article ? 'noun' : term.includes(' ') ? 'phrase' : 'other',
  meanings,
});
const check = (target: AnswerWord, track: QuestionKind, typed: string, library: readonly AnswerWord[] = [target]) => evaluateAnswer(target, track, typed, { library });

describe('English answers', () => {
  const apple = word('apple', 'apple', ['elma']);
  const monday = word('monday', 'Monday', ['pazartesi']);
  const dieOut = word('die-out', 'die out', ['nesli tükenmek']);
  const its = word('its', 'its', ['onun']);
  const itIs = word('it-s', 'it’s', ['o']);
  const colour = word('colour', 'colour/color', ['renk']);

  it('accept the word as saved, any of its slash forms, and a capital slip with a note', () => {
    expect(check(apple, 'to_word', 'apple')).toMatchObject({ result: 'correct' });
    expect(check(apple, 'to_word', 'Apple')).toMatchObject({ result: 'correct', note: 'case' });
    expect(check(monday, 'to_word', 'monday')).toMatchObject({ result: 'correct', note: 'case' });
    expect(check(colour, 'to_word', 'color').correct).toBe(true);
    expect(check(colour, 'to_word', 'colour').correct).toBe(true);
  });

  it('accept the American or British spelling with a note, whatever else is saved', () => {
    const british = word('british', 'colour', ['renk']);
    const other = word('other', 'color', ['boya']);
    const ask = (typed: string, variants: readonly string[] = ['color']) => evaluateAnswer(british, 'to_word', typed, { library: [british, other], variants });
    expect(ask('color')).toMatchObject({ result: 'correct', correct: true, note: 'variant' });
    expect(ask('Color')).toMatchObject({ result: 'correct', note: 'variant' });
    expect(ask('colour')).toMatchObject({ result: 'correct' });
    expect(evaluateAnswer(british, 'listen', 'color', { library: [british], variants: ['color'] })).toMatchObject({ correct: true, note: 'variant' });
    // Without the dictionary nothing is guessed: it is a close answer.
    expect(evaluateAnswer(british, 'to_word', 'color', { library: [british] })).toMatchObject({ result: 'typo', correct: false });
  });

  it('accept what the dictionary offers for a doubted spelling, as German does', () => {
    const wrong = word('wrong', 'recieve', ['almak']);
    const doubt = { article: false, offers: [{ term: 'receive', article: null }] };
    expect(evaluateAnswer(wrong, 'to_word', 'receive', { library: [wrong], doubt })).toMatchObject({ result: 'unknown_accepted', correct: true, note: 'dictionary' });
  });

  it('never read the start of an English answer as a German article', () => {
    expect(check(dieOut, 'to_word', 'die out')).toMatchObject({ result: 'correct' });
    expect(check(apple, 'to_word', 'der apple').correct).toBe(false);
  });

  it('keep apostrophes: its and it’s are two words, and either apostrophe writes the same one', () => {
    expect(check(its, 'to_word', "it's").correct).toBe(false);
    expect(check(itIs, 'to_word', "it's")).toMatchObject({ result: 'correct' });
    expect(check(itIs, 'to_word', 'its').correct).toBe(false);
  });

  it('name a slip, a mix-up and a synonym only among the learner’s own English words', () => {
    expect(check(apple, 'to_word', 'appel').result).toBe('typo');
    const pear = word('pear', 'pear', ['armut']);
    expect(check(apple, 'to_word', 'pear', [apple, pear]).result).toBe('other_word');
    const fall = word('fall', 'fall', ['sonbahar']);
    const autumn = word('autumn', 'autumn', ['sonbahar']);
    expect(check(autumn, 'to_word', 'fall', [autumn, fall]).result).toBe('also_valid');
    // The same spelling saved as a German word says nothing about an English answer.
    const germanAlso = word(uuid('de-also'), 'also', ['yani'], 'de');
    const englishSo = word('so', 'so', ['yani']);
    expect(check(englishSo, 'to_word', 'also', [englishSo, germanAlso]).result).toBe('wrong');
  });

  it('check meanings in any language: a capital I may be either I, while kir and kır stay apart', () => {
    const idea = word('idea', 'idea', ['Idea of something']);
    expect(check(idea, 'to_meaning', 'idea of something').correct).toBe(true);
    const dirt = word('dirt', 'dirt', ['kir']);
    expect(check(dirt, 'to_meaning', 'kır').correct).toBe(false);
    expect(check(dirt, 'to_meaning', 'KİR').correct).toBe(true);
  });

  it('check the meanings of German words the same way', () => {
    const fikir = word('fikir', 'Idee', ['Idea'], 'de', 'die');
    expect(check(fikir, 'to_meaning', 'idea').correct).toBe(true);
    expect(check(fikir, 'to_meaning', 'Idea').correct).toBe(true);
    const schmutz = word('schmutz', 'Schmutz', ['kir'], 'de', 'der');
    expect(check(schmutz, 'to_meaning', 'kır').correct).toBe(false);
    expect(check(schmutz, 'to_meaning', 'KİR').correct).toBe(true);
  });

  it('are never asked as an article, and an article answer is never right', () => {
    expect(tracksFor(apple, 'mixed')).toEqual(['to_word', 'to_meaning']);
    expect(tracksFor(apple, 'article')).toEqual([]);
    expect(isAccepted(check(apple, 'article', 'der').result)).toBe(false);
  });

  it('see an edit the way the answers do', () => {
    const before = { language: 'en' as const, term: 'its', article: null, meanings: ['onun'] };
    expect(affectedTracks(before, { ...before, term: "it's" })).toEqual(['to_word']);
    expect(affectedTracks(before, { ...before, term: 'Its' })).toEqual([]);
  });
});

describe('an English test', () => {
  const words = ['apple', 'pear', 'plum', 'cherry', 'grape'].map((term, i) => word(term, term, [['elma', 'armut', 'erik', 'kiraz', 'üzüm'][i]!]));

  it('asks both directions and never an article, with options from English words only', () => {
    const pool = createChoicePool(words);
    expect(testKindsFor(pool, words[0]!, 'mixed')).toEqual(['to_word', 'to_meaning']);
    const question = buildQuestion(pool, words[0]!, 'to_word', { random: () => 0.5 })!;
    expect(question.options).toHaveLength(4);
    expect(question.options.every((option) => option.word?.article === null)).toBe(true);
    expect(new Set(question.options.map((option) => option.wordId)).size).toBe(4);
    expect(buildQuestion(pool, words[0]!, 'article', { random: () => 0.5 })).toBeNull();
  });
});

describe('imports into English', () => {
  it('keep each row whole: an article a German parser took off goes back, and German warnings go', () => {
    const rows = [blankDraft('1', 0, { term: 'Apfel', article: 'der', meaning: 'elma', flags: ['article_lowercase', 'wrapped'] }), blankDraft('2', 1, { term: 'give up', meaning: 'vazgeçmek', flags: ['wrapped_word', 'article_missing'] })];
    const english = draftsFor('en', rows);
    expect(english.map((row) => [row.term, row.article, row.flags])).toEqual([
      ['der Apfel', '', ['wrapped']],
      ['give up', '', []],
    ]);
    expect(english[0]!.extracted).toEqual(rows[0]!.extracted);
    expect(draftsFor('de', rows)).toEqual(rows);
  });

  it('keep no German plural, which an English word could neither show nor edit', () => {
    const rows = [blankDraft('1', 0, { term: 'mouse', meaning: 'fare', plural: 'mice' })];
    expect(draftsFor('en', rows)[0]).toMatchObject({ term: 'mouse', article: '', plural: '' });
    expect(draftsFor('de', [blankDraft('2', 0, { term: 'Maus', article: 'die', meaning: 'fare', plural: 'Mäuse' })])[0]!.plural).toBe('Mäuse');
  });
});

describe('opening a record by its id', () => {
  let db: AppDatabase;
  beforeEach(async () => {
    db = await openDatabase({ name: uniqueDbName() });
    await seedLibrary(db);
    await db.words.add(makeWord(uuid('en-apple'), 'apple', null, 'elma', 'en'));
    await db.collections.add({ id: uuid('g-en'), language: 'en', kind: 'custom', name: 'Fruit', position: 9, sourceId: null, createdAt: T0 });
    await db.collectionMembers.add({ collectionId: uuid('g-en'), wordId: uuid('en-apple'), addedAt: T0 });
  });
  afterEach(() => db.close());

  it('finds a word or collection only in its own workspace', async () => {
    expect(await getWord(db, uuid('en-apple'), 'en')).toMatchObject({ term: 'apple' });
    expect(await getWord(db, uuid('en-apple'), 'de')).toBeNull();
    expect(await getWord(db, uuid('w-apfel'), 'en')).toBeNull();
    expect((await getCollectionWithWords(db, uuid('g-en'), 'en'))?.words.map((w) => w.id)).toEqual([uuid('en-apple')]);
    expect(await getCollectionWithWords(db, uuid('g-en'), 'de')).toBeNull();
    expect(await getCollectionWithWords(db, uuid('g-custom'), 'en')).toBeNull();
  });

  it('checks English words with the English dictionary, and accepts their other spelling', async () => {
    const validate = createEnglishValidator(realEnglishDictionary());
    await db.words.bulkAdd([makeWord(uuid('en-wrong'), 'recieve', null, 'almak', 'en'), makeWord(uuid('en-colour'), 'colour', null, 'renk', 'en')]);
    const practice = await loadPracticeData(db, validate, 'en');
    // Nothing German reached the check, and apple is a word.
    expect([...practice.flagged.keys()]).toEqual([uuid('en-wrong')]);
    expect(practice.flagged.get(uuid('en-wrong'))).toMatchObject([{ code: 'spelling', suggestions: [{ term: 'receive', article: null }, { term: 'relieve', article: null }] }]);
    const colour = practice.words.find((w) => w.id === uuid('en-colour'))!;
    expect(variantsOf(colour, practice.validate)).toEqual(['color']);
    expect(variantsOf(colour, null)).toEqual([]);
  });
});

describe('saved study state', () => {
  class MemoryStorage {
    items = new Map<string, string>();
    get length() {
      return this.items.size;
    }
    key = (i: number) => [...this.items.keys()][i] ?? null;
    getItem = (key: string) => this.items.get(key) ?? null;
    setItem = (key: string, value: string) => void this.items.set(key, value);
    removeItem = (key: string) => void this.items.delete(key);
    clear = () => this.items.clear();
  }
  let local: MemoryStorage;
  let session: MemoryStorage;
  beforeEach(() => {
    local = new MemoryStorage();
    session = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'localStorage');
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  });

  it('belongs to one language: each language has its own names', () => {
    saveSession('de', { id: 'term' });
    saveSession('en', { id: 'english' });
    expect([...session.items.keys()].sort()).toEqual(['vosli.practice-session.de', 'vosli.practice-session.en']);
    expect(readSavedSession('de')).toEqual({ id: 'term' });
    expect(readSavedSession('en')).toEqual({ id: 'english' });
    saveSession('en', null);
    expect(readSavedSession('de')).toEqual({ id: 'term' });
  });

  it('keeps each language’s way of studying, Listening too, without touching the other’s', () => {
    saveStudyChoice('en', { study: 'listen', direction: 'to_meaning' });
    expect(readStudyChoice('en').study).toBe('listen');
    expect(readStudyChoice('de').study).toBe('typed');
    saveStudyChoice('de', { study: 'cards', direction: 'to_word' });
    expect(readStudyChoice('en')).toEqual({ study: 'listen', direction: 'to_meaning' });
    expect(readStudyChoice('de')).toEqual({ study: 'cards', direction: 'to_word' });
    expect(parseStudyChoice({ study: 'cards', direction: 'to_word' }, 'en')).toEqual({ study: 'cards', direction: 'to_word' });
    expect(parseStudyChoice({ study: 'spoken', direction: 'to_meaning' }, 'en').study).toBe('typed');
  });

  it('keeps a Listening round in the language it was started in', () => {
    saveSession('en', { id: 'english-listening', items: [{ track: 'listen' }] });
    expect(readSavedSession('de')).toBeNull();
    expect(readSavedSession('en')).toMatchObject({ id: 'english-listening' });
  });
});
