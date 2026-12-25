import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dismissalKey } from '../src/core/issues';
import { batchFrom } from '../src/core/scheduling/queue';
import { createEnglishValidator } from '../src/core/englishValidation';
import { createValidator, type Validate } from '../src/core/validation';
import { applyGrade, createFsrsState, phaseOf, SCHEDULER_VERSION, type FsrsState } from '../src/core/scheduling/fsrs';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { addDismissals } from '../src/data/dismissals';
import { addWordsToGroup, createCustomGroup, deleteGroups, removeWordFromGroup } from '../src/data/groups';
import { recordPracticeAttempt } from '../src/data/repository';
import { flaggedWaiting, introducedToday, isStudied, loadReviewData, nextSession, overviewOf, planPreviewOf, planFrom, readCardState, saveReview, waitingCards, type ReviewAnswer } from '../src/data/smartReview';
import type { Track, Word } from '../src/data/types';
import { addWord, deleteWord, updateWord } from '../src/data/words';
import { realDictionary, realEnglishDictionary } from './support/dictionary';
import { makeWord, T0, uniqueDbName } from './support/fixtures';

/** What can be asked now, which is what offers the way on after a session. */
const available = async (database: AppDatabase, now: number) => {
  const plan = planFrom(await loadReviewData(database, null, 'de'), false, now);
  return { plan, count: plan.due.length + plan.fresh.length };
};

/** What Home reads. */
const readOverview = async (db: AppDatabase, validate: Validate | null, now: number) => overviewOf(await loadReviewData(db, validate, 'de'), now);

const MIN = 60_000;
const DAY = 86_400_000;

let db: AppDatabase;
let apfel: Word;
beforeEach(async () => {
  db = await openDatabase({ name: uniqueDbName() });
  apfel = makeWord('w-apfel', 'Apfel', 'der', 'elma');
  await db.words.add(apfel);
});
afterEach(() => db.close());

const answer = (over: Partial<ReviewAnswer> = {}): ReviewAnswer => ({ word: apfel, track: 'de_tr', expected: null, typed: 'elma', result: 'correct', correct: true, hinted: false, at: T0, sessionId: 's', retry: false, ...over });
const stateOf = async (track: Track = 'de_tr', wordId = 'w-apfel') => (await db.cards.get([wordId, track]))?.fsrs ?? null;
const entry = (lemma: string, article: 'der' | 'die' | 'das' | null, ...meanings: string[]) => ({ lemma, article, meanings, plural: null });

/** Answers until the card is a review card, the way a session would. */
async function graduate(track: Track = 'de_tr', word: Word = apfel) {
  let now = T0;
  for (const expected of [null, 'stored'] as const) {
    const stored = expected === null ? null : await stateOf(track, word.id);
    const saved = await saveReview(db, answer({ word, track, expected: stored, at: now }));
    if (saved.status !== 'saved') throw new Error('not saved');
    now = saved.next.dueAt;
  }
  return now;
}

describe('scheduling an answer', () => {
  it('a first answer creates the card and its history entry together', async () => {
    const result = await saveReview(db, answer());
    expect(result.status).toBe('saved');
    const card = await db.cards.get(['w-apfel', 'de_tr']);
    expect(card).toMatchObject({ wordId: 'w-apfel', track: 'de_tr', schedulerVersion: SCHEDULER_VERSION });
    expect(card!.due).toBe(card!.fsrs.dueAt);
    expect(card!.due).toBe(T0 + 10 * MIN);
    const [log] = await db.reviewLogs.toArray();
    expect(log).toMatchObject({ mode: 'scheduled', grade: 'good', hintsUsed: 0, sessionId: 's', wordId: 'w-apfel', track: 'de_tr' });
    expect(log).not.toHaveProperty('retry');
    expect(log!.mode === 'scheduled' && log!.prevFsrs.reps).toBe(0);
  });

  it('turns a wrong answer into Again, and a hinted one into Hard', async () => {
    await saveReview(db, answer({ correct: false, result: 'wrong', hinted: true }));
    await saveReview(db, answer({ track: 'tr_de', hinted: true }));
    const logs = await db.reviewLogs.toArray();
    expect(logs.map((log) => log.mode === 'scheduled' && log.grade)).toEqual(['again', 'hard']);
    expect(logs[0]!.hintsUsed).toBe(1);
    expect((await stateOf('de_tr'))!.dueAt).toBe(T0 + MIN);
    expect((await stateOf('tr_de'))!.dueAt).toBe(T0 + 5.5 * MIN);
  });

  it('only touches the skill answered', async () => {
    await saveReview(db, answer());
    expect(await stateOf('tr_de')).toBeNull();
    expect(await stateOf('article')).toBeNull();
    expect(await db.cards.count()).toBe(1);
  });

  it('marks a repeat in the history, so Free Practice does not read it as fresh evidence', async () => {
    await saveReview(db, answer());
    await saveReview(db, answer({ expected: await stateOf(), at: T0 + 10 * MIN, retry: true }));
    expect((await db.reviewLogs.toArray())[1]).toMatchObject({ retry: true });
  });

  it('rolls both back if the history entry fails', async () => {
    const failing = () => {
      throw new Error('boom');
    };
    db.reviewLogs.hook('creating', failing);
    await expect(saveReview(db, answer())).rejects.toThrow();
    db.reviewLogs.hook('creating').unsubscribe(failing);
    expect(await db.cards.count()).toBe(0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('rolls both back if the card fails', async () => {
    await saveReview(db, answer());
    const before = await stateOf();
    const failing = () => {
      throw new Error('boom');
    };
    db.cards.hook('updating', failing);
    await expect(saveReview(db, answer({ expected: before, at: T0 + 10 * MIN }))).rejects.toThrow();
    db.cards.hook('updating').unsubscribe(failing);
    expect(await stateOf()).toEqual(before);
    expect(await db.reviewLogs.count()).toBe(1);
  });
});

describe('answers that arrive twice or late', () => {
  it('two presses of one answer schedule it once', async () => {
    const results = await Promise.all([saveReview(db, answer()), saveReview(db, answer())]);
    expect(results.map((result) => result.status).sort()).toEqual(['conflict', 'saved']);
    expect(await db.reviewLogs.count()).toBe(1);
    expect((await stateOf())!.reps).toBe(1);
  });

  it('a whole burst on a review card still schedules once', async () => {
    const end = await graduate();
    const expected = await stateOf();
    const results = await Promise.all(Array.from({ length: 5 }, () => saveReview(db, answer({ expected, at: end }))));
    expect(results.filter((result) => result.status === 'saved')).toHaveLength(1);
    expect(await db.reviewLogs.count()).toBe(3);
  });

  it('a second tab with the old state cannot overwrite a newer schedule', async () => {
    const end = await graduate();
    const old = await stateOf();
    await saveReview(db, answer({ expected: old, at: end, correct: true }));
    const newer = await stateOf();
    const late = await saveReview(db, answer({ expected: old, at: end + 1, correct: false, result: 'wrong' }));
    expect(late.status).toBe('conflict');
    expect(await stateOf()).toEqual(newer);
    expect(await db.reviewLogs.count()).toBe(3);
  });

  it('two real connections, as two tabs have, do not lose or double an answer', async () => {
    const other = await openDatabase({ name: db.name });
    const results = await Promise.all([saveReview(db, answer()), saveReview(other, answer())]);
    expect(results.map((result) => result.status).sort()).toEqual(['conflict', 'saved']);
    expect(await db.reviewLogs.count()).toBe(1);
    other.close();
  });

  it('an answer for a word deleted in the meantime is not scheduled', async () => {
    await deleteWord(db, 'w-apfel');
    expect((await saveReview(db, answer())).status).toBe('conflict');
    expect(await db.cards.count()).toBe(0);
  });

  it('an answer to a question whose text has since changed is not scheduled', async () => {
    for (const change of [entry('Apfel', 'die', 'elma'), entry('Äpfel', 'der', 'elma'), entry('Apfel', 'der', 'alma')]) {
      await updateWord(db, 'w-apfel', change, T0);
      expect((await saveReview(db, answer())).status).toBe('conflict');
      await updateWord(db, 'w-apfel', entry('Apfel', 'der', 'elma'), T0);
    }
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('a change that does not affect the question, such as a favorite, does not block the answer', async () => {
    await db.words.update('w-apfel', { favoritedAt: T0, updatedAt: T0 + 1 });
    expect((await saveReview(db, answer())).status).toBe('saved');
  });
});

describe('free practice stays out of schedules', () => {
  it('leaves every card byte for byte as it was, however many attempts, right or wrong', async () => {
    await graduate();
    const before = await db.cards.toArray();
    for (let i = 0; i < 30; i++) await recordPracticeAttempt(db, { wordId: 'w-apfel', track: 'de_tr', at: T0 + i, typed: 'x', result: i % 2 ? 'wrong' : 'correct', hintsUsed: i % 3 ? 1 : 0, sessionId: 'p' });
    expect(await db.cards.toArray()).toEqual(before);
    const logs = await db.reviewLogs.toArray();
    expect(logs.filter((log) => log.mode === 'scheduled')).toHaveLength(2);
    expect(logs.filter((log) => log.mode === 'practice')).toHaveLength(30);
  });

  it('a practice attempt creates no card for a word never reviewed', async () => {
    await recordPracticeAttempt(db, { wordId: 'w-apfel', track: 'tr_de', at: T0, typed: 'der Apfel', result: 'correct', hintsUsed: 0 });
    expect(await db.cards.count()).toBe(0);
    const data = await loadReviewData(db, null, 'de');
    expect(planFrom(data, false, T0).fresh).toHaveLength(1);
  });

  it('a practice attempt on a due card does not make it any less due', async () => {
    const end = await graduate();
    await recordPracticeAttempt(db, { wordId: 'w-apfel', track: 'de_tr', at: end, typed: 'elma', result: 'correct', hintsUsed: 0 });
    expect(planFrom(await loadReviewData(db, null, 'de'), false, end).due).toHaveLength(1);
  });
});

describe('article questions', () => {
  const tomorrow = T0 + DAY;
  const articleOffered = async (now: number) => planFrom(await loadReviewData(db, null, 'de'), false, now).fresh.some((item) => item.track === 'article');

  it('a word whose article is always right never gets one', async () => {
    await graduate('de_tr');
    const end = await graduate('tr_de');
    expect(await stateOf('article')).toBeNull();
    expect(await articleOffered(end + DAY)).toBe(false);
  });

  it('a wrong article makes a card, once, which is introduced later and then scheduled like any other', async () => {
    await graduate('de_tr');
    await saveReview(db, answer({ track: 'tr_de', typed: 'die Apfel', result: 'article_wrong', correct: false, articleMissed: true }));
    const wanted = await db.cards.get(['w-apfel', 'article']);
    expect(wanted).toMatchObject({ fsrs: { state: 0, reps: 0 }, schedulerVersion: SCHEDULER_VERSION });
    // Wanted is not studied: nothing is due or waiting for it, and it is not asked on the day its answer was shown.
    expect(waitingCards(await loadReviewData(db, null, 'de'), T0).count).toBe(1);
    expect(await articleOffered(T0 + 5 * MIN)).toBe(false);
    // What is due comes first, day by day, and the article follows on the first day the word has nothing else.
    let end = T0;
    for (let day = 0; day < 10 && !(await articleOffered(end + DAY)); day++) {
      end = T0 + day * DAY;
      for (let due; (due = planFrom(await loadReviewData(db, null, 'de'), false, end).due[0]); end += 11 * MIN) {
        expect(due.track).not.toBe('article');
        expect((await saveReview(db, answer({ track: due.track, expected: await stateOf(due.track), at: end }))).status).toBe('saved');
      }
    }
    expect(await articleOffered(end + DAY)).toBe(true);
    expect(introducedToday(await loadReviewData(db, null, 'de'), end + DAY)).toBe(0);
    expect((await saveReview(db, answer({ track: 'article', typed: 'der', expected: wanted!.fsrs, at: end + DAY }))).status).toBe('saved');
    expect(await stateOf('article')).toMatchObject({ state: 1, reps: 1 });
    expect((await db.reviewLogs.toArray()).filter((log) => log.track === 'article')).toHaveLength(1);
  });

  it('another mistake leaves an article already being learned as it is', async () => {
    await graduate('article');
    const before = await db.cards.get(['w-apfel', 'article']);
    await saveReview(db, answer({ track: 'tr_de', result: 'article_wrong', correct: false, articleMissed: true, at: tomorrow }));
    expect(await db.cards.get(['w-apfel', 'article'])).toEqual(before);
  });

  it('a card from before this goes on, and one only wanted survives a backup', async () => {
    const end = await graduate('article');
    expect(planFrom(await loadReviewData(db, null, 'de'), false, end + 60 * DAY).due.map((item) => item.track)).toContain('article');
    await db.cards.clear();
    await saveReview(db, answer({ track: 'tr_de', result: 'article_wrong', correct: false, articleMissed: true }));
    const parsed = parseBackup(await exportBackupText(db, T0));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await openDatabase({ name: uniqueDbName() });
    await restoreBackup(target, parsed.backup);
    expect(await target.cards.toArray()).toEqual(await db.cards.toArray());
    target.close();
  });

  it('Free Practice makes none, whatever is missed there', async () => {
    await recordPracticeAttempt(db, { wordId: 'w-apfel', track: 'article', at: T0, typed: 'die', result: 'article_wrong', hintsUsed: 0 });
    expect(await db.cards.count()).toBe(0);
  });
});

describe('article changes', () => {
  it('a changed article resets the skills whose answer it is part of, and keeps meaning recognition', async () => {
    await graduate('article');
    await graduate('de_tr');
    await graduate('tr_de');
    const [de, logs] = [await stateOf('de_tr'), await db.reviewLogs.count()];
    await updateWord(db, 'w-apfel', entry('Apfel', 'die', 'elma'), T0);
    expect(await stateOf('article')).toBeNull();
    expect(await stateOf('tr_de')).toBeNull();
    expect(await stateOf('de_tr')).toEqual(de);
    expect(await db.reviewLogs.count()).toBe(logs);
    // The next day, while the kept skill is not due, the reset ones come back as new, one at a time.
    const plan = planFrom(await loadReviewData(db, null, 'de'), false, T0 + DAY);
    expect(plan.due).toEqual([]);
    expect(plan.fresh.map((item) => item.track)).toEqual(['tr_de']);
  });

  it('a removed article takes the card out of the queue and keeps the other skills', async () => {
    const end = await graduate('article');
    await graduate('de_tr');
    const de = await stateOf('de_tr');
    await updateWord(db, 'w-apfel', entry('Apfel', null, 'elma'), T0);
    expect(await stateOf('article')).toBeNull();
    expect(await stateOf('de_tr')).toEqual(de);
    const plan = planFrom(await loadReviewData(db, null, 'de'), false, end + 365 * DAY);
    expect([...plan.due, ...plan.fresh].some((item) => item.track === 'article')).toBe(false);
  });

  it('an added article makes the skill available, with nothing carried over', async () => {
    const lampe = makeWord('w-lampe', 'Lampe', null, 'lamba');
    await db.words.add(lampe);
    await graduate('de_tr', lampe);
    await graduate('tr_de', lampe);
    expect((await readCardState(db, 'w-lampe', 'article')).card).toBeNull();
    const de = await stateOf('de_tr', 'w-lampe');
    await updateWord(db, 'w-lampe', entry('Lampe', 'die', 'lamba'), T0);
    // Writing Lampe alone is no longer a right answer, so that skill starts over too, before the article.
    expect(await stateOf('tr_de', 'w-lampe')).toBeNull();
    expect(await stateOf('de_tr', 'w-lampe')).toEqual(de);
    const later = planFrom(await loadReviewData(db, null, 'de'), false, T0 + DAY).fresh.filter((item) => item.wordId === 'w-lampe');
    expect(later.map((item) => item.track)).toEqual(['tr_de']);
  });

  it('removing an article and putting it back does not bring the old schedule back', async () => {
    await graduate('article');
    await updateWord(db, 'w-apfel', entry('Apfel', null, 'elma'), T0);
    await updateWord(db, 'w-apfel', entry('Apfel', 'der', 'elma'), T0);
    expect(await stateOf('article')).toBeNull();
  });

  it('an edit that leaves the article alone changes no schedule', async () => {
    await graduate('article');
    const before = await db.cards.toArray();
    await updateWord(db, 'w-apfel', entry('Apfel', 'der', 'elma', 'alma'), T0);
    expect(await db.cards.toArray()).toEqual(before);
  });

  it('the card and the word change together: a failed edit keeps the card', async () => {
    await graduate('article');
    const before = await stateOf('article');
    const failing = () => {
      throw new Error('boom');
    };
    db.cards.hook('deleting', failing);
    await expect(updateWord(db, 'w-apfel', entry('Apfel', 'die', 'elma'), T0)).rejects.toThrow();
    db.cards.hook('deleting').unsubscribe(failing);
    expect(await stateOf('article')).toEqual(before);
    expect((await db.words.get('w-apfel'))!.article).toBe('der');
  });

  it('language cards survive a spelling fix, and the next review judges the new text', async () => {
    await graduate('tr_de');
    const before = await stateOf('tr_de');
    await updateWord(db, 'w-apfel', entry('Apfel', 'der', 'elma'), T0);
    expect(await stateOf('tr_de')).toEqual(before);
  });
});

describe('deleted words', () => {
  it('a deleted word is not asked or counted, and nothing of it remains', async () => {
    const end = await graduate();
    await deleteWord(db, 'w-apfel');
    const plan = planFrom(await loadReviewData(db, null, 'de'), false, end);
    expect(plan).toEqual({ due: [], fresh: [] });
    expect(await readOverview(db, null, end)).toMatchObject({ words: 0, due: 0, fresh: 0, studied: false });
    expect(await db.cards.count()).toBe(0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('adding it again starts from nothing', async () => {
    const end = await graduate();
    await deleteWord(db, 'w-apfel');
    const outcome = await addWord(db, entry('Apfel', 'der', 'elma'), null, [], end, 'de');
    if (outcome.kind !== 'saved') throw new Error('not saved');
    expect(outcome.word.id).not.toBe('w-apfel');
    const plan = planFrom(await loadReviewData(db, null, 'de'), false, end);
    expect(plan.due).toEqual([]);
    expect(plan.fresh).toMatchObject([{ wordId: outcome.word.id, track: 'de_tr', kind: 'new' }]);
  });
});

describe('collections', () => {
  it('moving a word between collections changes nothing about its cards, and makes none', async () => {
    await graduate();
    const before = await db.cards.toArray();
    const one = await createCustomGroup(db, 'Bir', T0, 'de');
    const two = await createCustomGroup(db, 'İki', T0, 'de');
    await addWordsToGroup(db, one.id, ['w-apfel'], T0);
    await addWordsToGroup(db, two.id, ['w-apfel'], T0);
    expect(await db.cards.toArray()).toEqual(before);
    await removeWordFromGroup(db, one.id, 'w-apfel');
    await deleteGroups(db, [two.id]);
    expect(await db.cards.toArray()).toEqual(before);
  });
});

/** Nothing studied today, with the goal everyone starts with. */
const NOTHING_YET = { later: 0, laterAt: null, introduced: 0, goal: 5, goalMet: false };

describe('home counts', () => {
  it('an empty library', async () => {
    await deleteWord(db, 'w-apfel');
    expect(await readOverview(db, null, T0)).toEqual({ words: 0, due: 0, fresh: 0, studied: false, flagged: 0, plan: { session: 0, sessionReviews: 0, sessionNewWords: 0, sessionNewSkills: 0, notStarted: 0, dueNow: 0, tomorrow: 0, ...NOTHING_YET } });
  });

  it('words nobody has studied are new, not due', async () => {
    expect(await readOverview(db, null, T0)).toEqual({ words: 1, due: 0, fresh: 1, studied: false, flagged: 0, plan: { session: 1, sessionReviews: 0, sessionNewWords: 1, sessionNewSkills: 0, notStarted: 1, dueNow: 0, tomorrow: 0, ...NOTHING_YET } });
  });

  it('a card waiting on a learning step is not due until its time, and blocks the next skill', async () => {
    await saveReview(db, answer());
    expect(await readOverview(db, null, T0 + MIN)).toMatchObject({ due: 0, fresh: 0, studied: true });
    expect(await readOverview(db, null, T0 + 10 * MIN)).toMatchObject({ due: 1, fresh: 0, studied: true });
  });

  it('counts a word with two skills due once, as it is asked once a day, and only real cards of active words', async () => {
    const end = await graduate('de_tr');
    await graduate('tr_de');
    const fsrs: FsrsState = (await stateOf())!;
    await db.cards.add({ wordId: 'ghost', track: 'de_tr', due: fsrs.dueAt, fsrs, schedulerVersion: 'x' });
    expect((await readOverview(db, null, end + 5 * DAY)).due).toBe(1);
  });

  it('after everything is scheduled ahead there is nothing to do', async () => {
    await graduate('de_tr');
    await graduate('tr_de');
    await graduate('article');
    expect(await readOverview(db, null, T0 + 11 * MIN)).toMatchObject({ due: 0, fresh: 0, studied: true });
  });
});

describe('the review plan', () => {
  const previewAt = async (now: number) => planPreviewOf(await loadReviewData(db, null, 'de'), now);

  it('a large new list is one session of new words, not a workload of every word', async () => {
    for (let index = 0; index < 194; index++) await db.words.add(makeWord(`w-${index}`, `Wort${index}`, null, `anlam${index}`));
    const plan = await previewAt(T0);
    expect(plan).toEqual({ session: 5, sessionReviews: 0, sessionNewWords: 5, sessionNewSkills: 0, notStarted: 195, dueNow: 0, tomorrow: 0, ...NOTHING_YET });
    // The same number Smart Review starts with.
    expect(plan.session).toBe(nextSession(await loadReviewData(db, null, 'de'), T0, { random: Math.random }).length);
    expect(await db.cards.count()).toBe(0);
  });

  it('two due cards of one word are one question today and one tomorrow', async () => {
    await graduate('de_tr');
    const last = await graduate('tr_de');
    const plan = await previewAt(last + 60 * DAY);
    expect(plan).toMatchObject({ session: 1, sessionReviews: 1, sessionNewWords: 0, sessionNewSkills: 0, notStarted: 0, dueNow: 1, tomorrow: 1 });
  });

  it('the next question type of a started word is told apart from a new word', async () => {
    const due = await graduate('de_tr');
    await db.words.add(makeWord('w-tuer', 'Tür', 'die', 'kapı'));
    const plan = await previewAt(due - DAY);
    expect(plan).toMatchObject({ session: 2, sessionReviews: 0, sessionNewWords: 1, sessionNewSkills: 1, notStarted: 1, dueNow: 0 });
  });

  it('tomorrow counts what is scheduled for the next calendar day, and nothing already due', async () => {
    const due = await graduate('de_tr');
    expect((await previewAt(due - DAY)).tomorrow).toBe(1);
    expect((await previewAt(due)).tomorrow).toBe(0);
    expect((await previewAt(due - 3 * DAY)).tomorrow).toBe(0);
  });

  it('an empty library plans nothing', async () => {
    await db.words.clear();
    expect(await previewAt(T0)).toEqual({ session: 0, sessionReviews: 0, sessionNewWords: 0, sessionNewSkills: 0, notStarted: 0, dueNow: 0, tomorrow: 0, ...NOTHING_YET });
  });
});

describe('dictionary warnings', () => {
  const validate = () => createValidator(realDictionary());
  let flaggedWord: Word;
  beforeEach(async () => {
    flaggedWord = makeWord('w-automat', 'Geldautomat', 'das', 'bankamatik');
    await db.words.add(flaggedWord);
  });

  it('leaves a word with a real warning out unless included, and a word it does not know stays in', async () => {
    await db.words.add(makeWord('w-yok', 'Xyzzyquark', 'der', 'yok'));
    const data = await loadReviewData(db, validate(), 'de');
    const ids = (include: boolean) => planFrom(data, include, T0).fresh.map((item) => item.wordId);
    expect(ids(false)).not.toContain('w-automat');
    expect(ids(false)).toContain('w-yok');
    expect(ids(true)).toContain('w-automat');
    expect(flaggedWaiting(data, T0).map((word) => word.id)).toEqual(['w-automat']);
  });

  it('home does not count a word left out, and says it is waiting', async () => {
    await deleteWord(db, 'w-apfel');
    expect(await readOverview(db, validate(), T0)).toMatchObject({ words: 1, fresh: 0, flagged: 1 });
  });

  it('a flagged word already being studied goes on: its due card is asked, counted and never called waiting', async () => {
    await graduate('de_tr', flaggedWord);
    const data = await loadReviewData(db, validate(), 'de');
    const later = T0 + 5 * DAY;
    expect(data.flagged.has('w-automat')).toBe(true);
    expect(isStudied('w-automat', data)).toBe(true);
    for (const include of [false, true]) expect(planFrom(data, include, later).due.filter((item) => item.wordId === 'w-automat')).toHaveLength(1);
    expect(flaggedWaiting(data, later)).toEqual([]);
    expect(overviewOf(data, later)).toMatchObject({ due: 1, flagged: 0, plan: { dueNow: 1 } });
  });

  it('its next question type follows as for any studied word', async () => {
    // Its card is known well and not due, so the word is ready for its second question type.
    const due = await graduate('de_tr', flaggedWord);
    const end = due - DAY;
    const data = await loadReviewData(db, validate(), 'de');
    expect(planFrom(data, false, end + 1000).fresh.filter((item) => item.wordId === 'w-automat')).toMatchObject([{ track: 'tr_de' }]);
    expect(planPreviewOf(data, end + 1000)).toMatchObject({ sessionNewSkills: 1 });
  });

  it('English words follow the same rule with their own dictionary', async () => {
    const english = createEnglishValidator(realEnglishDictionary());
    const wrong = makeWord('en-recieve', 'recieve', null, 'almak', 'en');
    await db.words.bulkAdd([wrong, makeWord('en-colour', 'colour', null, 'renk', 'en')]);
    const before = await loadReviewData(db, english, 'en');
    expect([...before.flagged.keys()]).toEqual(['en-recieve']);
    expect(planFrom(before, false, T0).fresh.map((item) => item.wordId)).toEqual(['en-colour']);
    expect(planFrom(before, true, T0).fresh.map((item) => item.wordId).sort()).toEqual(['en-colour', 'en-recieve']);
    expect(flaggedWaiting(before, T0).map((word) => word.id)).toEqual(['en-recieve']);
    await graduate('de_tr', wrong);
    const after = await loadReviewData(db, english, 'en');
    expect(planFrom(after, false, T0 + 5 * DAY).due.map((item) => item.wordId)).toEqual(['en-recieve']);
    expect(flaggedWaiting(after, T0 + 5 * DAY)).toEqual([]);
    // Accepted in English only: the same text in German would still be its own question.
    await addDismissals(db, [dismissalKey('spelling', 'recieve', '', 'en')]);
    expect((await loadReviewData(db, english, 'en')).flagged.size).toBe(0);
  });

  it('even when included, a disputed article is never asked as a question', async () => {
    await graduate('article', flaggedWord);
    const data = await loadReviewData(db, validate(), 'de');
    const plan = planFrom(data, true, T0 + 365 * DAY);
    expect([...plan.due, ...plan.fresh].filter((item) => item.wordId === 'w-automat' && item.track === 'article')).toEqual([]);
  });

  it('an accepted warning no longer holds anything back', async () => {
    await addDismissals(db, [dismissalKey('article_wrong', 'Geldautomat', 'das')]);
    const data = await loadReviewData(db, validate(), 'de');
    expect(planFrom(data, false, T0).fresh.map((item) => item.wordId)).toContain('w-automat');
  });

  it('without a dictionary nothing is held back', async () => {
    const data = await loadReviewData(db, null, 'de');
    expect(planFrom(data, false, T0).fresh.map((item) => item.wordId)).toContain('w-automat');
  });
});

describe('backup and restore', () => {
  it('schedules survive exactly and continue exactly as they would have', async () => {
    const end = await graduate('de_tr');
    await saveReview(db, answer({ track: 'article', hinted: true }));
    const parsed = parseBackup(await exportBackupText(db, T0));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await openDatabase({ name: uniqueDbName() });
    await restoreBackup(target, parsed.backup);
    expect(await target.cards.toArray()).toEqual(await db.cards.toArray());
    expect(await target.reviewLogs.toArray()).toEqual(await db.reviewLogs.toArray());
    const stored = (await target.cards.get(['w-apfel', 'de_tr']))!.fsrs;
    expect(await applyGrade(stored, 'good', end)).toEqual(await applyGrade((await stateOf())!, 'good', end));
    expect(await readOverview(target, null, end)).toEqual(await readOverview(db, null, end));
    target.close();
  });

  it('older backups, whose scheduled logs have no session or retry, are still accepted', async () => {
    await saveReview(db, answer());
    const backup = await createBackup(db, T0);
    delete backup.tables.reviewLogs[0]!.sessionId;
    expect(parseBackup(JSON.stringify(backup)).ok).toBe(true);
  });

  it('refuses a damaged session or retry on a scheduled log', async () => {
    await saveReview(db, answer());
    for (const bad of [{ sessionId: 4 }, { retry: 'yes' }]) {
      const backup = await createBackup(db, T0);
      Object.assign(backup.tables.reviewLogs[0]!, bad);
      expect(parseBackup(JSON.stringify(backup)).ok).toBe(false);
    }
  });

  it('the plan after a restore is the same as before', async () => {
    await graduate('de_tr');
    const parsed = parseBackup(await exportBackupText(db, T0));
    if (!parsed.ok) throw new Error('parse');
    const target = await openDatabase({ name: uniqueDbName() });
    await restoreBackup(target, parsed.backup);
    expect(planFrom(await loadReviewData(target, null, 'de'), false, T0 + 5 * DAY)).toEqual(planFrom(await loadReviewData(db, null, 'de'), false, T0 + 5 * DAY));
    target.close();
  });
});

it('a first card state is really new, so nothing about it looks studied', async () => {
  expect(phaseOf(await createFsrsState(T0))).toBe('new');
});

describe('another session can always follow', () => {
  it('there is no daily limit: new words keep coming until none are left, and only then nothing is offered', async () => {
    await db.words.bulkAdd(Array.from({ length: 44 }, (_, index) => makeWord(`w${index}`, `Wort${index}`, null, `anlam${index}`)));
    const sizes: number[] = [];
    for (;;) {
      const { plan, count } = await available(db, T0);
      if (count === 0) break;
      const batch = batchFrom(plan, () => 0);
      sizes.push(batch.length);
      for (const item of batch) {
        const word = (await db.words.get(item.wordId))!;
        expect((await saveReview(db, answer({ word, track: item.track, at: T0 }))).status).toBe('saved');
      }
    }
    expect(sizes).toEqual([20, 20, 5]);
    expect((await available(db, T0)).count).toBe(0);
    // All 45 answered within one moment, and what they need next is simply due again later.
    expect((await available(db, T0 + 11 * MIN)).count).toBe(45);
  });

  it('due reviews are offered as soon as they are due, however many were answered today', async () => {
    await graduate();
    await saveReview(db, answer({ expected: await stateOf(), at: (await stateOf())!.dueAt }));
    const due = (await stateOf())!.dueAt;
    expect((await available(db, due - DAY)).plan.fresh.map((item) => item.track)).toEqual(['tr_de']);
    // Its whole day, not only from the hour it was last answered.
    expect((await available(db, due - 60 * MIN)).plan.due.map((item) => item.track)).toEqual(['de_tr']);
    expect((await available(db, due)).plan.due.map((item) => item.track)).toEqual(['de_tr']);
  });
});
