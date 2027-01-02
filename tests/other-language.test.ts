import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasArticles, hasDictionary, hasRecordings, hasStarters, LEARNING_LANGUAGES } from '../src/core/languages/capabilities';
import { neutralReadings, sameEncoding, withoutDirectionMarks } from '../src/core/languages/other/neutral';
import { evaluateAnswer, hintsFor, type AnswerWord } from '../src/core/practice/answers';
import { createChoicePool, testKindsFor, type ChoiceWord } from '../src/core/practice/choices';
import { blankDraft, draftsFor } from '../src/core/importReview';
import { affectedTracks } from '../src/core/scheduling/invalidation';
import { searchWords } from '../src/core/search';
import { columnRolesFor, parseImportText, rowsFromTable } from '../src/core/tabular';
import { splitMeanings } from '../src/core/meanings';
import { validateFields } from '../src/core/vocabulary';
import { exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { addWordsToCollection, createCustomCollection } from '../src/data/collections';
import { commitImport } from '../src/data/importCommit';
import { readLearningLanguage, saveLearningLanguage } from '../src/data/learningMeta';
import { countLibrary, listWords } from '../src/data/repository';
import { loadReviewData, overviewOf } from '../src/data/smartReview';
import { addWord, LanguageMismatchError } from '../src/data/words';
import { loadValidator } from '../src/dictionary/loadDictionary';
import { meaningLang, textIn, wordLang } from '../src/ui/workspace';
import { studiesFor } from '../src/ui/practiceStorage';
import { T0, uniqueDbName } from './support/fixtures';

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => {
  open.splice(0).forEach((db) => db.close());
  vi.unstubAllGlobals();
});

const word = (term: string, meanings: string | string[] = 'x', id = term): AnswerWord => ({ id, language: 'other', term, article: null, meanings: [meanings].flat() });
const ask = (saved: string, typed: string, library: AnswerWord[] = []) => evaluateAnswer(word(saved), 'to_word', typed, { library: [word(saved), ...library] });
const askMeaning = (saved: string | string[], typed: string) => evaluateAnswer(word('w', saved), 'to_meaning', typed, { library: [] });

describe('what the Other workspace offers', () => {
  it('is the third and last, with nothing that belongs to one language', () => {
    expect(LEARNING_LANGUAGES).toEqual(['de', 'en', 'other']);
    expect(LEARNING_LANGUAGES.map(hasArticles)).toEqual([true, false, false]);
    for (const has of [hasDictionary, hasRecordings, hasStarters]) expect(LEARNING_LANGUAGES.map(has)).toEqual([true, true, false]);
    expect(studiesFor('other')).toEqual(['typed', 'cards', 'test']);
    expect(studiesFor('de')).toContain('listen');
    expect(columnRolesFor('other')).toEqual(['term', 'meaning', 'ignore']);
  });

  it('checks no word and reads no dictionary file', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const validate = await loadValidator('other');
    expect(validate!('teh', '', 'x').issues).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('claims no language or direction for its text, and names no meaning\'s language', () => {
    expect(textIn(wordLang('other'))).toEqual({ lang: '', dir: 'auto' });
    expect(textIn(meaningLang('other'))).toEqual({ lang: '', dir: 'auto' });
    expect(textIn(wordLang('de'))).toEqual({ lang: 'de' });
    // A German word's meaning may be Turkish, English or anything else, so nothing claims it is Turkish.
    expect(textIn(meaningLang('de'))).toEqual({ lang: undefined });
    expect(textIn(meaningLang('en'))).toEqual({ lang: undefined });
  });
});

describe('answers in any language', () => {
  it.each([
    ['full-width letters', 'ＡＢＣ', 'ABC'],
    ['half-width kana, with voicing marks', 'ガラス', 'ｶﾞﾗｽ'],
    ['Thai am', 'น้ำ', 'น้ํา'],
    ['decomposed Hangul', '한국', '한국'.normalize('NFD')],
    ['Arabic presentation forms', 'كتاب', 'ﻛﺘﺎﺏ'],
    ['a direction mark', 'كتاب', '\u200fكتاب'],
    ['a Chinese exclamation mark', '你好！', '你好'],
    ['a Japanese full stop', 'ありがとう。', 'ありがとう'],
    ['an Arabic question mark', 'كيف حالك؟', 'كيف حالك'],
    ['a Hindi danda', 'नमस्ते।', 'नमस्ते'],
    ['a note in full-width parentheses', '食べる（たべる）', '食べる'],
    ['a curly apostrophe', 'l’eau', "l'eau"],
  ])('accepts %s without a word', (_name, saved, typed) => {
    expect(ask(saved, typed)).toMatchObject({ result: 'correct' });
    expect(askMeaning(saved, typed).result).toBe('correct');
  });

  it.each([
    ['École', 'école'],
    ['Москва', 'москва'],
    ['ΟΔΟΣ', 'οδος'],
    ['İstanbul', 'istanbul'],
    ['ışık', 'IŞIK'],
    ['is', 'IS'],
  ])('notes capitals but accepts them: %s, %s', (saved, typed) => {
    expect(ask(saved, typed)).toMatchObject({ result: 'correct', note: 'case' });
    expect(askMeaning(saved, typed).result).toBe('correct');
  });

  it.each([
    ['été', 'ete'],
    ['año', 'ano'],
    ['bạn', 'ban'],
    ['ma', 'mà'],
    ['kır', 'kir'],
    ['kir', 'kır'],
    ['ёлка', 'елка'],
    ['かき', 'がき'],
    ['びよういん', 'びょういん'],
    ['की', 'कि'],
    ['كِتَاب', 'كتاب'],
    ['นี', 'นี้'],
    ['x²', 'x2'],
    ['①', '1'],
    ['cœur', 'coeur'],
    ['Straße', 'Strasse'],
    ['für', 'fuer'],
    ['colour', 'color'],
    ['its', "it's"],
    ['C#', 'C'],
    ['می‌خواهم', 'میخواهم'],
    ['學', '学'],
  ])('keeps %s and %s apart', (saved, typed) => {
    expect(ask(saved, typed).correct).toBe(false);
    expect(askMeaning(saved, typed).correct).toBe(false);
  });

  it('names a missing accent, but not a different vowel sign or voicing mark', () => {
    expect(ask('été', 'ete').result).toBe('transliteration');
    expect(ask('كِتَاب', 'كتاب').result).toBe('transliteration');
    expect(ask('की', 'कि').result).toBe('wrong');
    expect(ask('かき', 'がき').result).toBe('wrong');
  });

  it('parses no article and no umlaut spelling', () => {
    expect(ask('die out', 'die out')).toMatchObject({ result: 'correct' });
    expect(ask('die out', 'out').correct).toBe(false);
    expect(ask('Mano', 'die Mano').correct).toBe(false);
  });

  it('takes a text saved as another word for that word, capitals and all', () => {
    expect(ask('Morgen', 'morgen', [word('morgen', 'y')])).toMatchObject({ result: 'other_word', other: { term: 'morgen' } });
    expect(ask('Morgen', 'morgen', [word('morgen', 'x')]).result).toBe('also_valid');
    // Only words of this workspace are ever compared.
    expect(ask('Morgen', 'morgen', [{ ...word('morgen', 'y'), language: 'de' }])).toMatchObject({ result: 'correct', note: 'case' });
  });

  it('splits typed meanings at the commas of any script', () => {
    for (const typed of ['水、お水', 'お水，水', '水؛お水', '水, お水']) expect(askMeaning(['水', 'お水'], typed).result).toBe('correct');
    expect(askMeaning(['水', 'お水'], '水、火').correct).toBe(false);
  });

  it('gives hints in the script of the word, and none that would be the whole answer', () => {
    expect(hintsFor(word('ありがとう'), 'to_word').stages[0]).toBe('あ••••');
    expect(hintsFor(word('水'), 'to_word').stages).toEqual([]);
  });

  it('leaves German and English answers as they were', () => {
    const german: AnswerWord = { id: 'g', language: 'de', term: 'Apfel', article: 'der', meanings: ['elma'] };
    expect(evaluateAnswer(german, 'to_word', 'Apfel', { library: [german] }).result).toBe('article_missing');
    expect(evaluateAnswer(german, 'to_word', 'der ａpfel', { library: [german] }).correct).toBe(false);
    const english: AnswerWord = { id: 'e', language: 'en', term: 'ABC', article: null, meanings: ['水、お水'] };
    expect(evaluateAnswer(english, 'to_word', 'ＡＢＣ', { library: [english] }).correct).toBe(false);
    expect(splitMeanings('水、お水', 'de')).toEqual(['水、お水']);
    expect(splitMeanings('水、お水', 'en')).toEqual(['水、お水']);
  });
});

describe('the neutral forms', () => {
  it('never join two different small letters, whatever the language', () => {
    expect(neutralReadings('kır')).toEqual(['kır']);
    expect(neutralReadings('kir')).toEqual(['kir']);
    expect(neutralReadings('KIR')).toEqual(['kir', 'kır']);
    expect(neutralReadings('KİR')).toEqual(['kir']);
  });
  it('change only second encodings and invisible marks', () => {
    expect(sameEncoding('x² ① ½ ™ ﬁn')).toBe('x² ① ½ ™ fin');
    expect(withoutDirectionMarks('\u200fكتاب\u200e')).toBe('كتاب');
    expect(withoutDirectionMarks('می‌خواهم')).toBe('می‌خواهم');
  });
});

describe('Test, schedules and search', () => {
  const choice = (term: string, meaning: string): ChoiceWord => ({ ...word(term, meaning), pos: 'other' });
  it('asks words that differ by one sign or one accent', () => {
    for (const lemmas of [['कि', 'की', 'का', 'के', 'कु'], ['ma', 'má', 'mà', 'mả', 'mạ'], ['水', '火', '木', '金', '土']]) {
      const words = lemmas.map((term, i) => choice(term, `m${i}`));
      const pool = createChoicePool(words);
      for (const entry of words) expect(testKindsFor(pool, entry, 'mixed')).toEqual(['to_word', 'to_meaning']);
    }
  });

  it('keeps a schedule through a change no answer could notice, and drops it for a real one', () => {
    expect(affectedTracks(word('École'), word('école'))).toEqual([]);
    expect(affectedTracks(word('你好！'), word('你好'))).toEqual([]);
    expect(affectedTracks(word('año'), word('ano'))).toEqual(['to_word']);
  });

  it('finds words in any script, without their accents, and tells vowel signs apart', () => {
    const list = ['ＡＢＣ', 'น้ำ', 'كِتَاب', 'été', 'की', 'कि', 'İstanbul'].map((term) => ({ ...word(term, 'x'), plural: null }));
    const found = (query: string) => searchWords(list, query, 'other').map((entry) => entry.term);
    expect(found('abc')).toEqual(['ＡＢＣ']);
    expect(found('น้ํา')).toEqual(['น้ำ']);
    expect(found('كتاب')).toEqual(['كِتَاب']);
    expect(found('ete')).toEqual(['été']);
    expect(found('कि')).toEqual(['कि']);
    expect(found('istan')).toEqual(['İstanbul']);
  });
});

describe('importing any language', () => {
  const lines = (text: string) => {
    const parsed = parseImportText(text, 'paste', 'other');
    if (parsed.kind !== 'lines') throw new Error('expected lines');
    return draftsFor('other', parsed.rows.map((row) => blankDraft(String(row.rowIndex), row.rowIndex, row))).map((row) => [row.term, row.article, row.meaning]);
  };
  it('reads the separators of other scripts', () => {
    expect(lines('水：su\n水，su\n水；su\nكتاب، kitap\n水 - su\n水＝su')).toEqual([['水', '', 'su'], ['水', '', 'su'], ['水', '', 'su'], ['كتاب', '', 'kitap'], ['水', '', 'su'], ['水', '', 'su']]);
  });
  it('takes no German article off a word', () => {
    expect(lines('die Mano - el\nMano, die\nDas Boot = the boat')).toEqual([['die Mano', '', 'el'], ['Mano', '', 'die'], ['Das Boot', '', 'the boat']]);
    const table = parseImportText('Word,Meaning\n"Mano, die",el\nder Apfel,elma', 'file', 'other');
    if (table.kind !== 'table') throw new Error('expected a table');
    expect(table).toMatchObject({ confident: true, mapping: { hasHeader: true } });
    expect(rowsFromTable(table.table, table.mapping, 'other').map((row) => [row.term, row.article])).toEqual([['Mano, die', ''], ['der Apfel', '']]);
  });
  it('drops only invisible direction marks from the text it keeps', () => {
    expect(lines('\u200fكِتَاب\u200e - ＡＢＣ')).toEqual([['كِتَاب', '', 'ＡＢＣ']]);
  });
  it('asks for a meaning when there is only a separator', () => {
    expect(validateFields('水', '', '、', '', 'other')).toEqual(['meaning_missing']);
  });
});

describe('storage', () => {
  const add = (db: AppDatabase, term: string, meaning: string, language: 'de' | 'en' | 'other') => addWord(db, { term, article: null, meanings: [meaning], plural: null }, null, [], T0, language);

  it('keeps the same spelling as three words, one per workspace', async () => {
    const db = await fresh();
    for (const language of LEARNING_LANGUAGES) expect((await add(db, 'Hand', 'el', language)).kind).toBe('saved');
    expect(await countLibrary(db)).toMatchObject({ words: { de: 1, en: 1, other: 1 } });
    for (const language of LEARNING_LANGUAGES) expect((await listWords(db, language)).map((entry) => entry.language)).toEqual([language]);
    expect((await add(db, 'Hand', 'el', 'other')).kind).toBe('conflict');
  });

  it('refuses articles and links to another workspace', async () => {
    const db = await fresh();
    await expect(addWord(db, { term: 'Hand', article: 'die', meanings: ['el'], plural: null }, null, [], T0, 'other')).rejects.toBeInstanceOf(LanguageMismatchError);
    const saved = await add(db, 'mano', 'el', 'other');
    if (saved.kind !== 'saved') throw new Error('not saved');
    const german = await createCustomCollection(db, 'Körper', T0, 'de');
    await expect(addWordsToCollection(db, german.id, [saved.word.id], T0)).rejects.toBeInstanceOf(LanguageMismatchError);
  });

  it('plans reviews of its own words, with nothing flagged and no article card', async () => {
    const db = await fresh();
    await add(db, 'mano', 'el', 'other');
    await add(db, 'hand', 'el', 'en');
    const overview = overviewOf(await loadReviewData(db, await loadValidator('other'), 'other'), T0);
    expect(overview).toMatchObject({ words: 1, fresh: 1, due: 0, flagged: 0 });
  });

  it('comes back from a backup, with its workspace open', async () => {
    const db = await fresh();
    await add(db, 'Haus', 'ev', 'de');
    await add(db, 'كتاب', 'kitap', 'other');
    await commitImport(db, { source: { language: 'other', fileName: 'a.csv', fileHash: 'h' }, drafts: [blankDraft('r', 0, { term: '水', meaning: 'su、お水' })], target: { kind: 'none' } } as Parameters<typeof commitImport>[1], T0);
    await saveLearningLanguage(db, 'other');
    const parsed = parseBackup(await exportBackupText(db, T0));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    expect(parsed.contents).toMatchObject({ words: { de: 1, en: 0, other: 2 }, learningLanguage: 'other' });
    const target = await fresh();
    await restoreBackup(target, parsed.backup);
    expect(await readLearningLanguage(target)).toBe('other');
    expect((await listWords(target, 'other')).map((entry) => [entry.term, entry.meanings]).sort()).toEqual([['水', ['su', 'お水']], ['كتاب', ['kitap']]].sort());
  });

  it('refuses an article on one of its words in a backup', async () => {
    const db = await fresh();
    await add(db, 'mano', 'el', 'other');
    const backup = JSON.parse(await exportBackupText(db, T0)) as { tables: { words: { article: string | null }[] } };
    backup.tables.words[0]!.article = 'die';
    expect(parseBackup(JSON.stringify(backup)).ok).toBe(false);
  });
});
