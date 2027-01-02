import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { STORED_MEANINGS_MAX } from '../src/core/limits';
import { SCHEDULER_VERSION } from '../src/core/scheduling/fsrs';
import { studyDayOf } from '../src/core/studyDay';
import { decideCard, type CardSide } from '../src/core/sync/card';
import { same } from '../src/core/sync/same';
import { joinWord, mergeWord, toldApart } from '../src/core/sync/word';
import { addWordsToCollection, createCustomCollection, deleteCollections, removeWordsFromCollection, renameCollection } from '../src/data/collections';
import { addDismissals, readDismissals } from '../src/data/dismissals';
import { commitImport } from '../src/data/importCommit';
import { blankDraft } from '../src/core/importReview';
import { readDailyGoal, readGoalHistory, saveDailyGoal } from '../src/data/learningMeta';
import { connect } from '../src/data/sync/account';
import { bringBack, chooseCards, letGo, listHeld, type CardChoice } from '../src/data/sync/held';
import { addStarterCollection } from '../src/data/starter';
import type { Card, ScheduledLog, Word } from '../src/data/types';
import { deleteWord, setFavorite, updateWord } from '../src/data/words';
import { makeCard, makeWord, T0 } from './support/fixtures';
import { uuid } from './support/ids';
import { reviewOf, unexplained } from './support/syncDevices';
import { add, devicesOf, expectAgreement, freshDevice, settleAll, USER } from './support/syncPair';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const word = (over: Partial<Word> = {}): Word => ({ ...makeWord(uuid('w'), 'Bank', null, 'banka'), ...over });
const draftOf = ({ term, article, plural, meanings }: Word) => ({ term, article, plural, meanings });
/** Both orders of arrival: whoever goes first, the result is the same. */
const eachWay = [
  ['first', [0, 1]],
  ['second', [1, 0]],
] as const;

describe('one word from two versions', () => {
  const base = word();
  it('keeps what each side changed in different fields', () => {
    const { word: merged, gaveWay } = mergeWord(base, word({ plural: 'Banken', updatedAt: T0 + 1 }), word({ meanings: ['banka', 'kıyı'], updatedAt: T0 + 2 }));
    expect([merged.plural, merged.meanings, merged.updatedAt, gaveWay]).toEqual(['Banken', ['banka', 'kıyı'], T0 + 2, false]);
  });

  it('takes the text whole from the later edit, and from the cloud when neither is later', () => {
    const mine = word({ term: 'Ufer', article: 'das', pos: 'noun', updatedAt: T0 + 5 });
    const theirs = word({ term: 'Sitzbank', article: 'die', pos: 'noun', updatedAt: T0 + 3 });
    expect(mergeWord(base, mine, theirs)).toMatchObject({ gaveWay: true, word: { term: 'Ufer', article: 'das', identityKey: 'Ufer|das' } });
    expect(mergeWord(base, theirs, mine).word).toMatchObject({ term: 'Ufer', article: 'das' });
    expect(mergeWord(base, mine, { ...theirs, updatedAt: T0 + 5 }).word).toMatchObject({ term: 'Sitzbank', article: 'die', identityKey: 'Sitzbank|die' });
  });

  it('adds what either added and drops what either removed', () => {
    const three = word({ meanings: ['a', 'b', 'c'] });
    const merged = mergeWord(three, word({ meanings: ['a', 'c', 'd'] }), word({ meanings: ['a', 'b', 'e'] })).word;
    expect(merged.meanings).toEqual(['a', 'e', 'd']);
  });

  it('never leaves a word without a meaning', () => {
    const two = word({ meanings: ['a', 'b'] });
    expect(mergeWord(two, word({ meanings: ['a'], updatedAt: T0 + 9 }), word({ meanings: ['b'], updatedAt: T0 + 1 })).word.meanings).toEqual(['a']);
  });

  it('keeps a new way of writing a meaning, which is no other meaning', () => {
    expect(mergeWord(base, word({ meanings: ['Banka'] }), word({ plural: 'Banken' })).word.meanings).toEqual(['Banka']);
  });

  it('judges a favorite by itself, whatever the text says', () => {
    const marked = word({ favoritedAt: T0 + 5 });
    expect(mergeWord(base, marked, word({ updatedAt: T0 + 99 })).word.favoritedAt).toBe(T0 + 5);
    expect(mergeWord(base, base, marked).word.favoritedAt).toBe(T0 + 5);
    expect(mergeWord(base, marked, word({ favoritedAt: T0 + 7 })).word.favoritedAt).toBe(T0 + 7);
    expect(mergeWord(marked, word({ favoritedAt: null }), word({ favoritedAt: T0 + 9 })).word.favoritedAt).toBeNull();
    expect(mergeWord(null, word(), marked).word.favoritedAt).toBe(T0 + 5);
  });

  it('counts nothing as removed without a common past', () => {
    expect(mergeWord(null, word({ meanings: ['a'], plural: 'x' }), word({ meanings: ['b'] })).word).toMatchObject({ meanings: ['b', 'a'], plural: 'x' });
    expect(joinWord(word({ meanings: ['a'], favoritedAt: T0, createdAt: T0 - 5 }), word({ meanings: ['b'] }))).toMatchObject({ meanings: ['b', 'a'], favoritedAt: T0, createdAt: T0 - 5 });
  });

  it('tells two words apart by a meaning, or a number when all are taken', () => {
    expect(toldApart(word(), (key) => key === 'Bank|')).toMatchObject({ senseTag: 'banka', identityKey: 'Bank||banka' });
    expect(toldApart(word(), (key) => key !== 'Bank||banka (3)').senseTag).toBe('banka (3)');
  });

  it('tells null from absent', () => {
    expect([same({ a: null }, {}), same({ a: undefined }, {}), same({}, { a: undefined }), same({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), same([], {})]).toEqual([false, true, true, true, false]);
  });
});

describe('one card from two', () => {
  const answer = (id: string, at: number, over: Partial<ScheduledLog> = {}): ScheduledLog => ({ id: uuid(id), mode: 'scheduled', wordId: uuid('w'), track: 'to_meaning', at, day: studyDayOf(at), result: 'correct', grade: 'good', schedulerVersion: SCHEDULER_VERSION, ...over });
  const card = (dueAt: number, lastReviewAt = T0, stability = 5): Card => ({ ...makeCard(uuid('w')), fsrs: { stability, difficulty: 5, state: 2, learningStep: 0, dueAt, lastReviewAt, lastReviewDay: studyDayOf(lastReviewAt) } });
  const side = (own: Card | null, history: ScheduledLog[] = [], over: Partial<CardSide<Card>> = {}): CardSide<Card> => ({ card: own, history, changed: true, outdated: false, ...over });

  it('goes on from the last agreed card when the history does not explain it', async () => {
    const agreed = card(T0 + 5 * DAY);
    const [one, two] = [answer('a', T0 + DAY), answer('b', T0 + 2 * DAY)];
    const decision = await decideCard({ base: agreed, mine: side(card(1, T0 + DAY), [one]), theirs: side(card(2, T0 + 2 * DAY), [two]), history: [two, one] });
    expect(decision).toMatchObject({ kind: 'card', card: { fsrs: { lastReviewAt: T0 + 2 * DAY } } });
    if (decision.kind === 'card') expect(decision.card!.fsrs.stability).toBeGreaterThan(agreed.fsrs.stability);
  });

  it('chooses neither when nothing explains them', async () => {
    const [mine, theirs] = [side(card(1)), side(card(2))];
    expect(await decideCard({ base: null, mine, theirs, history: [] })).toEqual({ kind: 'held', why: 'card' });
    const early = answer('a', T0 - DAY);
    expect(await decideCard({ base: card(3), mine: side(card(1), [early]), theirs, history: [early] })).toEqual({ kind: 'held', why: 'card' });
  });

  it('leaves answers of a scheduler it does not know to a later version', async () => {
    const later = { ...card(1), schedulerVersion: 'vosli-v9' };
    expect(await decideCard({ base: null, mine: side(card(2)), theirs: side(later), history: [] })).toEqual({ kind: 'held', why: 'scheduler' });
    // One side alone needs no arithmetic, so it is taken as it is.
    expect(await decideCard({ base: null, mine: side(null, [], { changed: false }), theirs: side(later), history: [] })).toEqual({ kind: 'card', card: later });
  });

  it('never lets an answer to an outdated text form the card', async () => {
    const stale = answer('a', T0 + 5 * DAY);
    const theirs = card(9, T0 + DAY);
    expect(await decideCard({ base: null, mine: side(card(1, T0 + 5 * DAY), [stale], { outdated: true }), theirs: side(theirs), history: [stale] })).toEqual({ kind: 'card', card: theirs });
    expect(await decideCard({ base: null, mine: side(card(1), [stale], { outdated: true }), theirs: side(null), history: [stale] })).toEqual({ kind: 'restart', after: stale.at, card: null });
    expect(await decideCard({ base: null, mine: side(card(1), [stale], { outdated: true }), theirs: side(theirs, [], { outdated: true }), history: [stale] })).toMatchObject({ kind: 'restart', card: null });
  });
});

describe('edits on two devices', () => {
  it.each(eachWay)('end in one word, when the %s device is heard first', async (_, order) => {
    const { server, devices } = await devicesOf(2);
    const saved = await add(devices[0]!.db, 'Bank', 'banka');
    await settleAll(devices);
    await updateWord(devices[0]!.db, saved.id, { ...draftOf(saved), plural: 'Banken' }, T0 + HOUR);
    await updateWord(devices[1]!.db, saved.id, { ...draftOf(saved), meanings: ['banka', 'kıyı'] }, T0 + 2 * HOUR);
    await setFavorite(devices[0]!.db, saved.id, true, T0 + 3 * HOUR);
    for (const at of order) await devices[at]!.sync();
    await settleAll(devices);
    expect(await devices[0]!.db.words.toArray()).toMatchObject([{ plural: 'Banken', meanings: ['banka', 'kıyı'], favoritedAt: T0 + 3 * HOUR }]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('names a word whose text had to give way', async () => {
    const { devices } = await devicesOf(2);
    const saved = await add(devices[0]!.db, 'Bank', 'banka');
    await settleAll(devices);
    await updateWord(devices[0]!.db, saved.id, { ...draftOf(saved), term: 'Banc' }, T0 + HOUR);
    await updateWord(devices[1]!.db, saved.id, { ...draftOf(saved), term: 'Banq' }, T0 + 2 * HOUR);
    await devices[0]!.sync();
    expect((await devices[1]!.sync()).report.notices).toEqual([{ kind: 'text', id: saved.id, name: 'Banq' }]);
  });

  it('tells two words apart that were edited into one, and both stay', async () => {
    const { server, devices } = await devicesOf(2);
    const [one, two] = [await add(devices[0]!.db, 'eins', 'bir'), await add(devices[0]!.db, 'zwei', 'iki')];
    await settleAll(devices);
    await updateWord(devices[0]!.db, one.id, { ...draftOf(one), term: 'drei' }, T0 + HOUR);
    await updateWord(devices[1]!.db, two.id, { ...draftOf(two), term: 'drei' }, T0 + HOUR);
    await settleAll(devices);
    expect((await devices[0]!.db.words.toArray()).map((entry) => entry.identityKey).sort()).toEqual(['drei|', 'drei||iki']);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('lets two words exchange their names in one request', async () => {
    const { server, devices } = await devicesOf(2);
    const [one, two] = [await add(devices[0]!.db, 'eins', 'bir'), await add(devices[0]!.db, 'zwei', 'iki')];
    await settleAll(devices);
    const { db } = devices[0]!;
    await updateWord(db, one.id, { ...draftOf(one), term: 'x' }, T0 + 1);
    await updateWord(db, two.id, { ...draftOf(two), term: 'eins' }, T0 + 2);
    await updateWord(db, one.id, { ...draftOf(one), term: 'zwei' }, T0 + 3);
    await settleAll(devices);
    expect((await devices[1]!.db.words.get(one.id))!.term).toBe('zwei');
    expect(server.refusals).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('holds both versions when they no longer fit into one, and joins them once they do', async () => {
    const { server, devices } = await devicesOf(2);
    const [a, b] = [devices[0]!, devices[1]!];
    const saved = await add(a.db, 'viel', 'çok');
    await settleAll(devices);
    const many = (from: string) => Array.from({ length: STORED_MEANINGS_MAX - 100 }, (_, at) => `${from}${at}`);
    await updateWord(a.db, saved.id, { ...draftOf(saved), meanings: ['çok', ...many('a')] }, T0 + 1);
    await updateWord(b.db, saved.id, { ...draftOf(saved), meanings: ['çok', ...many('b')] }, T0 + 2);
    await reviewOf(b.db, (await b.db.words.get(saved.id))!, 'to_word', T0 + 3);
    const other = await add(b.db, 'anders', 'başka');
    await a.sync();
    const outcome = await b.sync();
    expect(outcome.status).toBe('done');
    expect(outcome.report.notices).toMatchObject([{ kind: 'too_large', name: 'viel' }]);
    expect(outcome.waiting.every((entry) => entry.reason === 'held')).toBe(true);
    // Nothing was cut or replaced on either side, and the rest went.
    expect((await b.db.words.get(saved.id))!.meanings).toContain('b7');
    expect((server.dump(USER).get(`words/${saved.id}`) as Word).meanings).toContain('a7');
    expect(server.dump(USER).has(`words/${other.id}`)).toBe(true);

    const now = (await b.db.words.get(saved.id))!;
    await updateWord(b.db, saved.id, { ...draftOf(now), meanings: ['çok', 'b1'] }, T0 + 4);
    await settleAll(devices);
    const joined = (await a.db.words.get(saved.id))!.meanings;
    expect([joined.includes('a7'), joined.includes('b1'), joined.includes('b7')]).toEqual([true, true, false]);
    expect(await listHeld(b.db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});

describe('the same thing added on two devices', () => {
  it.each(eachWay)('becomes one word with both histories, when the %s device is heard first', async (_, order) => {
    const { server, devices } = await devicesOf(2);
    const words = [await add(devices[0]!.db, 'Haus', 'ev', { article: 'das' }), await add(devices[1]!.db, 'Haus', 'bina', { article: 'das' })];
    for (const at of [0, 1]) await reviewOf(devices[at]!.db, words[at]!, 'to_meaning', T0 + (at + 1) * DAY);
    const list = await createCustomCollection(devices[1]!.db, 'Zor', T0, 'de');
    await addWordsToCollection(devices[1]!.db, list.id, [words[1]!.id], T0);
    for (const at of order) await devices[at]!.sync();
    await settleAll(devices);
    const { db } = devices[0]!;
    const [kept, ...rest] = await db.words.toArray();
    expect(rest).toEqual([]);
    expect([kept!.id, [...kept!.meanings].sort()]).toEqual([words[order[0]]!.id, ['bina', 'ev']]);
    expect((await db.reviewLogs.toArray()).map((log) => log.wordId)).toEqual([kept!.id, kept!.id]);
    expect(await db.collectionMembers.toArray()).toMatchObject([{ collectionId: list.id, wordId: kept!.id }]);
    expect(await unexplained(db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('joins two starter sets, their lists and their words on the first synchronization', { timeout: 30_000 }, async () => {
    const { server, devices } = await devicesOf(1);
    await addStarterCollection(devices[0]!.db, 'de', 'Essentials', 'en', T0);
    await devices[0]!.sync();
    const other = await freshDevice(server);
    await addStarterCollection(other.db, 'de', 'essentials', 'tr', T0 + 1);
    const count = await other.db.words.count();
    await connect(other.db, USER, 'join');
    const outcome = await other.sync();
    expect([outcome.report.joinedWords, outcome.report.joinedCollections]).toEqual([count, 1]);
    await settleAll([...devices, other]);
    expect([await other.db.words.count(), await other.db.collections.count(), await other.db.collectionMembers.count()]).toEqual([count, 1, count]);
    expect((await other.db.words.toCollection().first())!.meanings.length).toBeGreaterThan(1);
    expect(await expectAgreement(server, [...devices, other])).toEqual([]);
  });

  it('keeps two lists of one name that were made later', async () => {
    const { server, devices } = await devicesOf(2);
    for (const { db } of devices) await createCustomCollection(db, 'Zor', T0, 'de');
    await settleAll(devices);
    expect(await devices[0]!.db.collections.count()).toBe(2);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('joins one file imported twice, with its list and rows', async () => {
    const { server, devices } = await devicesOf(2);
    for (const [at, { db }] of devices.entries())
      await commitImport(db, { source: { language: 'de', fileName: 'a.pdf', fileHash: 'h' }, drafts: [blankDraft('r', 0, { page: 1, term: 'Tag', meaning: 'gün' }), blankDraft('s', 1 + at, { page: 1, term: `nur${at}`, meaning: 'x' })], target: { kind: 'none' }, collections: { pdfName: 'a.pdf' } }, T0);
    await settleAll(devices);
    const { db } = devices[1]!;
    expect([await db.sources.count(), await db.collections.count(), await db.words.count(), await db.collectionMembers.count(), await db.importRows.count()]).toEqual([1, 1, 3, 3, 3]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('never joins across languages', async () => {
    const { server, devices } = await devicesOf(2);
    await add(devices[0]!.db, 'Hand', 'el', { language: 'de' });
    await add(devices[1]!.db, 'Hand', 'el', { language: 'en' });
    await add(devices[1]!.db, 'Hand', 'el', { language: 'other' });
    await createCustomCollection(devices[0]!.db, 'Ev', T0, 'de');
    await createCustomCollection(devices[1]!.db, 'Ev', T0, 'en');
    await settleAll(devices);
    expect((await devices[0]!.db.words.toArray()).map((entry) => entry.language).sort()).toEqual(['de', 'en', 'other']);
    expect(await devices[0]!.db.collections.count()).toBe(2);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});

describe('answers on two devices', () => {
  it.each(eachWay)('make one card, the same as if one device had them all, when the %s is heard first', async (_, order) => {
    const { server, devices } = await devicesOf(2);
    const saved = await add(devices[0]!.db, 'Tag', 'gün');
    await reviewOf(devices[0]!.db, saved, 'to_meaning', T0 + 1);
    await settleAll(devices);
    await reviewOf(devices[0]!.db, saved, 'to_meaning', T0 + DAY);
    await reviewOf(devices[1]!.db, saved, 'to_meaning', T0 + 2 * DAY, false);
    await reviewOf(devices[0]!.db, saved, 'to_meaning', T0 + 3 * DAY);
    server.now = T0 + 4 * DAY;
    for (const at of order) await devices[at]!.sync();
    await settleAll(devices);
    const { db } = devices[0]!;
    expect(await db.reviewLogs.count()).toBe(4);
    expect(await unexplained(db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  /** Two copies of a restored card whose history is gone, each answered further before they ever met. */
  const apart = async () => {
    const { server, devices } = await devicesOf(1);
    const other = await freshDevice(server);
    const both = [devices[0]!, other];
    const known = { ...makeCard(uuid('w')), fsrs: { stability: 9, difficulty: 5, state: 2, learningStep: 0, dueAt: T0 + 9 * DAY, lastReviewAt: T0, lastReviewDay: studyDayOf(T0) } };
    for (const [at, { db }] of both.entries()) {
      await db.words.add(word());
      await db.cards.add(known);
      await reviewOf(db, word(), 'to_meaning', T0 + (at + 1) * HOUR, at === 0);
    }
    await devices[0]!.sync();
    await connect(other.db, USER, 'join');
    return { server, devices: both, outcome: await other.sync() };
  };

  it.each(['device', 'account', 'sooner'] as CardChoice[])('ask the learner when they cannot be reconciled, who chooses: %s', async (choice) => {
    const { server, devices, outcome } = await apart();
    const { db } = devices[1]!;
    const key = `${uuid('w')}/to_meaning`;
    expect(outcome.report.notices).toMatchObject([{ kind: 'card', name: 'Bank' }]);
    const [held] = await listHeld(db);
    const mine = (await db.cards.toArray())[0]!;
    const theirs = (held as { card: Card }).card;
    expect(same(mine, theirs)).toBe(false);
    // Study goes on meanwhile, and both answers are already in the history.
    expect(await db.reviewLogs.count()).toBe(2);
    expect((server.dump(USER).get(`cards/${key}`) as Card).fsrs).toEqual(theirs.fsrs);
    await devices[1]!.sync();
    expect(await db.cards.toArray()).toEqual([mine]);

    await chooseCards(db, [key], choice, T0);
    await settleAll(devices);
    const sooner = mine.fsrs.dueAt < theirs.fsrs.dueAt ? mine : theirs;
    expect(await devices[0]!.db.cards.toArray()).toEqual([{ device: mine, account: theirs, sooner }[choice]]);
    expect(await devices[0]!.db.reviewLogs.count()).toBe(2);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});

describe('answers to a text that another device changed', () => {
  const start = async () => {
    const { server, devices } = await devicesOf(2);
    const saved = await add(devices[0]!.db, 'Bank', 'banka');
    await reviewOf(devices[0]!.db, saved, 'to_meaning', T0 + 1);
    await settleAll(devices);
    server.now = T0 + 9 * DAY;
    return { server, devices, saved, edit: (at: number) => updateWord(devices[0]!.db, saved.id, { ...draftOf(saved), meanings: ['kıyı'] }, at) };
  };

  for (const [when, editAt] of [
    ['before', T0 + DAY],
    ['after', T0 + 5 * DAY],
  ] as const) {
    it.each(eachWay)(`stay in the history and form no card, the edit ${when} them, the %s heard first`, async (_, order) => {
      const { server, devices, saved, edit } = await start();
      await edit(editAt);
      await reviewOf(devices[1]!.db, saved, 'to_meaning', T0 + 3 * DAY);
      const given = await devices[1]!.db.reviewLogs.toArray();
      for (const at of order) await devices[at]!.sync();
      await settleAll(devices);
      const { db } = devices[1]!;
      expect((await db.words.get(saved.id))!.meanings).toEqual(['kıyı']);
      expect(await db.cards.count()).toBe(0);
      for (const log of given) expect(await db.reviewLogs.get(log.id)).toEqual(log);
      // The next answer starts the skill, on every device.
      await reviewOf(db, (await db.words.get(saved.id))!, 'to_meaning', T0 + 8 * DAY);
      expect(await unexplained(db)).toEqual([]);
      await settleAll(devices);
      expect(await expectAgreement(server, devices)).toEqual([]);
    });
  }

  it('leave the card of the new text as it is', async () => {
    const { server, devices, saved, edit } = await start();
    const edited = await edit(T0 + DAY);
    await reviewOf(devices[0]!.db, edited, 'to_meaning', T0 + 2 * DAY);
    const standing = await devices[0]!.db.cards.toArray();
    await reviewOf(devices[1]!.db, saved, 'to_meaning', T0 + 3 * DAY, false);
    await settleAll(devices);
    expect(await devices[1]!.db.cards.toArray()).toEqual(standing);
    // What it knows is still there after the next answer, on either device.
    await reviewOf(devices[1]!.db, (await devices[1]!.db.words.get(saved.id))!, 'to_meaning', T0 + 4 * DAY);
    await reviewOf(devices[0]!.db, edited, 'to_meaning', T0 + 5 * DAY);
    await settleAll(devices);
    const [card] = await devices[0]!.db.cards.toArray();
    expect(card!.fsrs.lastReviewAt).toBe(T0 + 5 * DAY);
    expect(card!.fsrs.stability).toBeGreaterThan(standing[0]!.fsrs.stability);
    expect(await listHeld(devices[0]!.db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('still count where the edit does not touch them', async () => {
    const { server, devices, saved } = await start();
    await updateWord(devices[0]!.db, saved.id, { ...draftOf(saved), term: 'Ufer' }, T0 + DAY);
    await reviewOf(devices[1]!.db, saved, 'to_meaning', T0 + 3 * DAY);
    await settleAll(devices);
    expect(await devices[0]!.db.cards.toArray()).toMatchObject([{ track: 'to_meaning', fsrs: { lastReviewAt: T0 + 3 * DAY } }]);
    expect(await unexplained(devices[0]!.db)).toEqual([]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('form no card when the merged text is new to both', async () => {
    const { server, devices, saved } = await start();
    // Term from one, meaning from the other: asking for the word is a new question everywhere.
    const one = await updateWord(devices[0]!.db, saved.id, { ...draftOf(saved), term: 'Ufer' }, T0 + DAY);
    const two = await updateWord(devices[1]!.db, saved.id, { ...draftOf(saved), meanings: ['kıyı'] }, T0 + DAY + 1);
    await reviewOf(devices[0]!.db, one, 'to_word', T0 + 2 * DAY);
    await reviewOf(devices[1]!.db, two, 'to_word', T0 + 3 * DAY);
    await settleAll(devices);
    const { db } = devices[0]!;
    expect(await db.words.toArray()).toMatchObject([{ term: 'Ufer', meanings: ['kıyı'] }]);
    expect(await db.cards.where('[wordId+track]').equals([saved.id, 'to_word']).count()).toBe(0);
    expect((await db.reviewLogs.toArray()).filter((log) => log.mode === 'scheduled' && log.track === 'to_word')).toHaveLength(2);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });
});

describe('deletions', () => {
  const start = async () => {
    const { server, devices } = await devicesOf(2);
    const saved = await add(devices[0]!.db, 'Tag', 'gün');
    const list = await createCustomCollection(devices[0]!.db, 'Zor', T0, 'de');
    await addWordsToCollection(devices[0]!.db, list.id, [saved.id], T0);
    await reviewOf(devices[0]!.db, saved, 'to_meaning', T0 + 1);
    await settleAll(devices);
    return { server, devices, saved, list };
  };

  it('stand against a device that only slept', async () => {
    const { server, devices, saved } = await start();
    await deleteWord(devices[0]!.db, saved.id);
    await settleAll(devices);
    expect([await devices[1]!.db.words.count(), await devices[1]!.db.reviewLogs.count(), (await listHeld(devices[1]!.db)).length]).toEqual([0, 0, 0]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it.each(eachWay)('keep a word studied elsewhere for the learner, who brings it back, when the %s is heard first', async (_, order) => {
    const { server, devices, saved } = await start();
    await deleteWord(devices[0]!.db, saved.id);
    await reviewOf(devices[1]!.db, saved, 'to_meaning', T0 + HOUR);
    const history = await devices[1]!.db.reviewLogs.toArray();
    for (const at of order) await devices[at]!.sync();
    await settleAll(devices);
    const keeper = devices[order[1]]!;
    expect([await devices[0]!.db.words.count(), await devices[1]!.db.words.count()]).toEqual([0, 0]);
    expect(await listHeld(keeper.db)).toMatchObject([{ why: 'deleted', word: { term: 'Tag' } }]);
    await bringBack(keeper.db, saved.id, T0 + 2 * HOUR);
    await settleAll(devices);
    for (const { db } of devices) {
      expect(await db.words.get(saved.id)).toEqual(saved);
      expect(await db.reviewLogs.toArray()).toEqual(history);
      expect(await db.collectionMembers.count()).toBe(1);
      expect(await unexplained(db)).toEqual([]);
    }
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('are final once the learner agrees', async () => {
    const { server, devices, saved } = await start();
    await deleteWord(devices[0]!.db, saved.id);
    await setFavorite(devices[1]!.db, saved.id, true, T0 + 2);
    await settleAll(devices);
    await letGo(devices[1]!.db, saved.id);
    await settleAll(devices);
    expect([(await listHeld(devices[1]!.db)).length, server.dump(USER).has(`words/${saved.id}`)]).toEqual([0, false]);
  });

  it('let a member be taken out and put back', async () => {
    const { server, devices, saved, list } = await start();
    await removeWordsFromCollection(devices[0]!.db, list.id, [saved.id]);
    await settleAll(devices);
    expect(await devices[1]!.db.collectionMembers.count()).toBe(0);
    await addWordsToCollection(devices[1]!.db, list.id, [saved.id], T0 + 5);
    await settleAll(devices);
    expect(await devices[0]!.db.collectionMembers.toArray()).toMatchObject([{ addedAt: T0 + 5 }]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('of a list name it when it was changed elsewhere, and keep its words', async () => {
    const { server, devices, list } = await start();
    await renameCollection(devices[1]!.db, list.id, 'Leicht');
    await deleteCollections(devices[0]!.db, [list.id]);
    await devices[0]!.sync();
    expect((await devices[1]!.sync()).report.notices).toEqual([{ kind: 'collection_deleted', id: list.id, name: 'Leicht' }]);
    await settleAll(devices);
    expect([await devices[1]!.db.words.count(), await devices[1]!.db.collections.count()]).toEqual([1, 0]);
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('take an answer from no other word when two devices bring one back', async () => {
    const { server, devices, saved } = await start();
    const third = await freshDevice(server);
    await connect(third.db, USER, 'join');
    await third.sync();
    const all = [...devices, third];
    await deleteWord(devices[0]!.db, saved.id);
    for (const [at, { db }] of [devices[1]!, third].entries()) await reviewOf(db, saved, 'to_meaning', T0 + (at + 1) * HOUR);
    await settleAll(all);
    // Its name went to another word meanwhile, with which one of the two becomes one.
    const next = await add(devices[0]!.db, 'Tag', 'gündüz');
    await bringBack(devices[1]!.db, saved.id);
    await settleAll(all);
    await bringBack(third.db, saved.id);
    await settleAll(all);
    const answers = (await third.db.reviewLogs.toArray()).filter((log) => log.mode === 'scheduled');
    expect(await third.db.words.get(next.id)).toBeDefined();
    expect(new Set(answers.map((log) => log.at))).toEqual(new Set([T0 + 1, T0 + HOUR, T0 + 2 * HOUR]));
    expect(await expectAgreement(server, all)).toEqual([]);
  });
});

describe('settings', () => {
  it('keep every study day and every accepted warning of both', async () => {
    const { server, devices } = await devicesOf(2);
    await saveDailyGoal(devices[0]!.db, 'steady', T0 + DAY);
    await saveDailyGoal(devices[1]!.db, 'strong', T0 + 2 * DAY);
    await addDismissals(devices[0]!.db, ['a']);
    await addDismissals(devices[1]!.db, ['b']);
    await settleAll(devices);
    for (const { db } of devices) {
      expect((await readGoalHistory(db)).length).toBe(3);
      expect([...(await readDismissals(db))].sort()).toEqual(['a', 'b']);
      // The choice that was still unsent when both met.
      expect(await readDailyGoal(db)).toBe('strong');
    }
    expect(await expectAgreement(server, devices)).toEqual([]);
  });

  it('leave the learning language to each device', async () => {
    const { server, devices } = await devicesOf(2);
    await devices[0]!.db.meta.put({ key: 'learningLanguage', value: 'en' });
    await settleAll(devices);
    expect(await devices[1]!.db.meta.get('learningLanguage')).toEqual({ key: 'learningLanguage', value: 'de' });
    expect([...server.dump(USER).keys()].filter((key) => key.startsWith('meta/')).sort()).toEqual(['meta/dailyGoal', 'meta/goalHistory']);
  });
});
