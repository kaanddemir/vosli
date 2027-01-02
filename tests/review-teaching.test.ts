import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateAnswer, type AnswerWord, type Evaluation } from '../src/core/practice/answers';
import type { Candidate } from '../src/core/scheduling/queue';
import { missedArticle, gradeFor, secondChance } from '../src/core/scheduling/rating';
import { allowSecondTry, askItem, createReviewSession, INTRODUCTION_GAP, isIntroducing, leaveFeedback, leaveIntroduction, nextStep, recordAnswer, reviveReviewSession, summarizeReview, type ReviewSession } from '../src/core/scheduling/reviewSession';
import { createBackup, parseBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { isAnotherWord } from '../src/data/practice';
import { recordPracticeAttempt } from '../src/data/repository';
import { introducedToday, loadReviewData, nextSession, saveReview, unfamiliarWords, type ReviewAnswer } from '../src/data/smartReview';
import { createEnglishValidator } from '../src/core/languages/en/validation';
import { createGermanValidator } from '../src/core/languages/de/validation';
import { realDictionary, realEnglishDictionary } from './support/dictionary';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { uuid } from './support/ids';

const MIN = 60_000;
const DAY = 86_400_000;
const RIGHT: Evaluation = { result: 'correct', correct: true, note: null, other: null };
const WRONG: Evaluation = { result: 'wrong', correct: false, note: null, other: null };
const saved = (dueAt = T0 + 5 * DAY) => ({ status: 'saved' as const, dueAt });
const fresh = (...ids: string[]): Candidate[] => ids.map((wordId) => ({ wordId, track: 'to_meaning', kind: 'new', since: T0, newWord: true }));
const show = (session: ReviewSession) => {
  const step = nextStep(session, T0);
  if (step.kind !== 'question') throw new Error(step.kind);
  return askItem(session, step.index);
};

describe('meeting a new word', () => {
  it('shows a few words, then asks them in the same order, and goes on like that', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    let session = createReviewSession('s', false, fresh(...ids), new Set(ids));
    const seen: string[] = [];
    for (;;) {
      if (nextStep(session, T0).kind === 'finished') break;
      session = show(session);
      const id = session.items[session.current!]!.wordId;
      if (isIntroducing(session)) {
        seen.push(`+${id}`);
        session = leaveIntroduction(session);
      } else {
        seen.push(id);
        session = leaveFeedback(recordAnswer(session, 'x', RIGHT, saved(), T0));
      }
    }
    expect(INTRODUCTION_GAP).toBe(3);
    expect(seen).toEqual(['+a', '+b', '+c', '+d', 'a', 'b', 'c', 'd', '+e', '+f', 'e', 'f']);
  });

  it('counts nothing until the word is asked, and survives a reload before and after it is seen', () => {
    let session = show(createReviewSession('s', false, fresh('a', 'b'), new Set(['a', 'b'])));
    expect(isIntroducing(reviveReviewSession(JSON.parse(JSON.stringify(session)))!)).toBe(true);
    session = leaveIntroduction(session);
    expect(session.items[0]).toMatchObject({ attempts: 0, first: null });
    expect(summarizeReview(session).newWords).toEqual([]);
    const back = reviveReviewSession(JSON.parse(JSON.stringify(session)))!;
    expect(back.items[0]!.introduce).toBeUndefined();
    expect(back.items[1]!.introduce).toBe(true);
  });

  it('never introduces the next skill of a known word, a due card, or a word already familiar', () => {
    const batch: Candidate[] = [{ wordId: 'due', track: 'to_meaning', kind: 'review', since: T0 }, { wordId: 'skill', track: 'to_word', kind: 'new', since: T0 }, ...fresh('known')];
    const session = createReviewSession('s', false, batch, new Set(['due', 'skill']));
    expect(session.items.some((item) => item.introduce)).toBe(false);
  });
});

describe('one more try', () => {
  const word = (id: string, term: string, article: AnswerWord['article'], meaning: string, language: AnswerWord['language'] = 'de'): AnswerWord => ({ id, term, article, meanings: [meaning], language });
  const tuer = word('1', 'Tür', 'die', 'kapı');
  const wohnung = word('2', 'Wohnung', 'die', 'ev, daire');
  const haus = word('3', 'Haus', 'das', 'ev');
  const chance = (target: AnswerWord, typed: string, library: AnswerWord[] = []) => secondChance(evaluateAnswer(target, 'to_word', typed, { library: [target, ...library] }));

  it('is for writing that was off, in every kind of slip', () => {
    expect(chance(wohnung, 'die Wohnug')).toBe('slip');
    expect(chance(wohnung, 'die wohnung')).toBe('slip');
    expect(chance(tuer, 'die Tur')).toBe('slip');
    expect(chance(tuer, 'Tür')).toBe('slip');
    expect(chance(word('9', 'receive', null, 'almak', 'en'), 'recieve')).toBe('slip');
    expect(chance(word('9', 'été', null, 'yaz', 'other'), 'ete')).toBe('slip');
  });

  it('is not for a word that was not recalled, a wrong article or a mix-up', () => {
    expect(chance(wohnung, 'der Tisch')).toBeNull();
    expect(chance(wohnung, '')).toBeNull();
    expect(chance(tuer, 'der Tür')).toBeNull();
    expect(chance(haus, 'die Tür', [tuer])).toBeNull();
    expect(chance(wohnung, 'die Wohnung')).toBeNull();
  });

  it('after a synonym asks for the word that was meant', () => {
    const also = word('4', 'Heim', 'das', 'ev');
    expect(evaluateAnswer(haus, 'to_word', 'das Heim', { library: [haus, also] }).result).toBe('also_valid');
    expect(chance(haus, 'das Heim', [also])).toBe('synonym');
  });

  it('knows a real word from a slip, by the dictionary of the language', () => {
    const german = createGermanValidator(realDictionary());
    const mixUp = (term: string, typed: string) => isAnotherWord({ term, language: 'de' }, typed, german);
    expect(mixUp('Haus', 'die Maus')).toBe(true);
    expect(mixUp('Haus', 'maus')).toBe(true);
    expect(mixUp('Haus', 'das Hsus')).toBe(false);
    expect(mixUp('Hund', 'der Hunde')).toBe(false);
    const english = createEnglishValidator(realEnglishDictionary());
    expect(isAnotherWord({ term: 'receive', language: 'en' }, 'recieve', english)).toBe(false);
    expect(isAnotherWord({ term: 'house', language: 'en' }, 'mouse', english)).toBe(true);
    expect(isAnotherWord({ term: 'Haus', language: 'de' }, 'Maus', null)).toBe(false);
  });

  it('comes once, is kept through a reload, and is gone with the question', () => {
    let session = allowSecondTry(show(createReviewSession('s', false, fresh('a', 'b'))), { typed: 'x', result: 'typo' });
    expect(allowSecondTry(session, { typed: 'y', result: 'typo' })).toBe(session);
    expect(reviveReviewSession(JSON.parse(JSON.stringify(session)))!.firstTry).toEqual({ typed: 'x', result: 'typo' });
    session = recordAnswer(session, 'xx', RIGHT, saved(), T0);
    expect(session.answered?.corrected).toBe(true);
    expect(session.items[0]!.first).toBe('corrected');
    expect(show(leaveFeedback(session)).firstTry).toBeNull();
  });

  it('grades recall, help and failure apart', () => {
    expect([gradeFor(true, false), gradeFor(true, true), gradeFor(false, true)]).toEqual(['good', 'hard', 'again']);
  });
});

describe('the summary', () => {
  it('keeps words just met out of what was remembered', () => {
    const batch: Candidate[] = [...['r1', 'r2', 'r3', 'r4'].map((wordId): Candidate => ({ wordId, track: 'to_meaning', kind: 'review', since: T0 })), { wordId: 'skill', track: 'to_word', kind: 'new', since: T0 }, ...fresh('n1', 'n2', 'unasked')];
    let session = createReviewSession('s', false, batch);
    const go = (evaluation: Evaluation, before: (s: ReviewSession) => ReviewSession = (s) => s) => {
      session = leaveFeedback(recordAnswer(before(show(session)), 'x', evaluation, saved(), T0));
    };
    go(RIGHT);
    go(RIGHT, (s) => ({ ...s, hinted: true, hints: 1 }));
    go(RIGHT, (s) => allowSecondTry(s, { typed: 'y', result: 'typo' }));
    go(WRONG);
    // A synonym, and still not the word asked.
    go({ ...RIGHT, result: 'also_valid' }, (s) => allowSecondTry(s, { typed: 'y', result: 'also_valid' }));
    go(WRONG);
    go(RIGHT);
    const summary = summarizeReview(session);
    expect(summary).toMatchObject({ reviewed: 5, remembered: 1, withHint: 1, afterFix: 1, notRemembered: 2 });
    expect(summary.newWords.map((item) => item.wordId)).toEqual(['n1', 'n2']);
    expect(summary.toReview).toHaveLength(4);
  });
});

describe('stored answers', () => {
  let db: AppDatabase;
  const apfel = makeWord(uuid('w-apfel'), 'Apfel', 'der', 'elma');
  beforeEach(async () => {
    db = await openDatabase({ name: uniqueDbName() });
    await db.words.add(apfel);
  });
  afterEach(() => db.close());
  const answer = (over: Partial<ReviewAnswer> = {}): ReviewAnswer => ({ word: apfel, track: 'to_word', expected: null, result: 'correct', correct: true, hinted: false, at: T0, retry: false, ...over });

  it.each([
    ['a clean answer', {}, 'good'],
    ['a slip put right', { firstTry: { typed: 'der Apfl', result: 'typo' } }, 'hard'],
    ['the word asked, after a synonym', { firstTry: { typed: 'die Frucht', result: 'also_valid' } }, 'good'],
    ['only synonyms', { result: 'also_valid', firstTry: { typed: 'die Frucht', result: 'also_valid' } }, 'again'],
    ['a slip not put right', { result: 'typo', correct: false, firstTry: { typed: 'der Apfl', result: 'typo' } }, 'again'],
  ] as const)('%s', async (_name, over, grade) => {
    expect((await saveReview(db, answer(over as Partial<ReviewAnswer>))).status).toBe('saved');
    const [log] = await db.reviewLogs.toArray();
    expect(log).toMatchObject({ grade });
    for (const field of ['typed', 'firstTry']) expect(log).not.toHaveProperty(field);
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('nothing the learner typed is in a backup', async () => {
    await saveReview(db, answer({ result: 'also_valid', firstTry: { typed: 'die Frucht', result: 'also_valid' } }));
    const text = JSON.stringify(await createBackup(db, T0));
    expect(parseBackup(text).ok).toBe(true);
    expect(text).not.toContain('Frucht');
  });

  it('introduces a word nobody has shown to know, and only that', async () => {
    const batch = async () => nextSession(await loadReviewData(db, null, 'de', T0), T0);
    const unfamiliar = async () => [...(await unfamiliarWords(db, await batch(), await db.words.toArray()))];
    const practiced = (result: 'correct' | 'also_valid' | 'unknown_accepted' | 'wrong', hinted: boolean, at: number) => recordPracticeAttempt(db, { wordId: uuid('w-apfel'), track: 'to_meaning', at, result, ...(hinted ? { hinted } : {}) });
    expect(await unfamiliar()).toEqual([uuid('w-apfel')]);
    await practiced('correct', true, T0 + 1);
    expect(await unfamiliar()).toEqual([uuid('w-apfel')]);
    await practiced('correct', false, T0 + 2);
    expect(await unfamiliar()).toEqual([]);
    // Right, but another word than the one asked.
    await practiced('also_valid', false, T0 + 3);
    expect(await unfamiliar()).toEqual([uuid('w-apfel')]);
    await practiced('unknown_accepted', false, T0 + 3.5);
    expect(await unfamiliar()).toEqual([]);
    await practiced('wrong', false, T0 + 3.6);
    expect(await unfamiliar()).toEqual([uuid('w-apfel')]);
    await practiced('correct', false, T0 + 4);
    // Its text changed since.
    await db.words.update(uuid('w-apfel'), { updatedAt: T0 + 10 * MIN });
    expect(await unfamiliar()).toEqual([uuid('w-apfel')]);
    // Meeting it writes nothing: no card, and nothing towards the daily goal.
    expect(await db.cards.count()).toBe(0);
    expect(introducedToday(await loadReviewData(db, null, 'de', T0), T0)).toBe(0);
  });
});

describe('what counts as an article mistake', () => {
  const noun = { term: 'Tür', article: 'die' as const };
  const of = (result: 'article_wrong' | 'article_missing' | 'typo' | 'wrong' | 'correct', correct = false, term?: string) => ({ result, correct, other: term ? { term, article: 'der' as const, meanings: ['x'] } : null });

  it('a wrong article, or one left out and not put right', () => {
    expect(missedArticle(noun, of('article_wrong'))).toBe(true);
    expect(missedArticle(noun, of('article_missing'), { typed: 'Tur', result: 'typo' })).toBe(true);
    expect(missedArticle(noun, of('wrong'), { typed: 'Tür', result: 'article_missing' })).toBe(true);
    expect(missedArticle(noun, of('article_wrong', false, 'Tür'))).toBe(true);
  });

  it('not one put right, a forgotten or misspelled word, or the article of another word', () => {
    expect(missedArticle(noun, of('correct', true), { typed: 'Tür', result: 'article_missing' })).toBe(false);
    expect(missedArticle(noun, of('correct', true))).toBe(false);
    expect(missedArticle(noun, of('wrong'))).toBe(false);
    expect(missedArticle(noun, of('typo'))).toBe(false);
    expect(missedArticle(noun, of('article_wrong', false, 'Pforte'))).toBe(false);
    expect(missedArticle({ term: 'danke', article: null }, of('article_wrong'))).toBe(false);
  });
});
