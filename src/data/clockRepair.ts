import Dexie from 'dexie';
import { goalHistoryFrom, withGoal } from '../core/goalHistory';
import type { FsrsState } from '../core/scheduling/fsrs';
import { replay } from '../core/scheduling/replay';
import { studyDayOf } from '../core/studyDay';
import type { AppDatabase } from './db';
import { GOAL_HISTORY_KEY, ONBOARDING_KEY } from './learningMeta';
import type { Card, ReviewLog } from './types';
import { noteUnsaved } from './unsaved';

/**
 * Records saved while the device's clock was set ahead. A card answered then waits for a day that may be a year away.
 * A moment is the same in every time zone, so travel never makes one lie ahead. No device can tell which of its two
 * clocks was the wrong one: only the learner can, so nothing is changed before they say today's date is right.
 */

/** A clock a little fast, or set by hand to another zone, puts itself right within a day and is left alone. */
const TOLERANCE_MS = 24 * 60 * 60 * 1000;

export interface FutureRecords {
  answers: number;
  words: number;
}

/** What is dated later than now, if any of it is by more than a day. Null when there is nothing to repair. */
export async function findFutureRecords(db: AppDatabase, now: number): Promise<FutureRecords | null> {
  return db.transaction('r', db.words, db.reviewLogs, async () => {
    const far = now + TOLERANCE_MS;
    if (!(await db.reviewLogs.where('at').above(far).first()) && !(await db.words.where('updatedAt').above(far).first())) return null;
    const [logs, words] = await Promise.all([db.reviewLogs.where('at').above(now).toArray(), db.words.where('updatedAt').above(now).count()]);
    return { answers: logs.filter((log) => log.mode !== 'reset').length, words };
  });
}

const sameState = (a: FsrsState, b: FsrsState | null): boolean => b !== null && (Object.keys(a) as (keyof FsrsState)[]).every((key) => a[key] === b[key]);

/**
 * Where each moment still to come belongs instead. All move back together, so that the last is now and the time
 * between them stays; any that would then come before what was saved with the right clock follow right after it. Later
 * stays later and equal stays equal, across every table.
 */
export function movedBack(future: Iterable<number>, latest: number, now: number): Map<number, number> {
  const ordered = [...new Set(future)].sort((a, b) => a - b);
  const ahead = (ordered.at(-1) ?? now) - now;
  return new Map(ordered.map((at, index) => [at, Math.max(at - ahead, latest + index + 1)]));
}

/**
 * A card after some of its answers got other moments. `history` is what it was, `moved` what it is now. A card its
 * history does not explain keeps what it knows, and only its dates move.
 */
export async function cardAfterMove(card: Card, history: readonly ReviewLog[], moved: readonly ReviewLog[], at: (moment: number) => number): Promise<Card> {
  const { fsrs } = card;
  if (fsrs.lastReviewAt === null) return { ...card, fsrs: { ...fsrs, dueAt: at(fsrs.dueAt) } };
  if (sameState(fsrs, await replay(history))) return { ...card, fsrs: (await replay(moved))! };
  const lastReviewAt = at(fsrs.lastReviewAt);
  if (lastReviewAt === fsrs.lastReviewAt) return card;
  return { ...card, fsrs: { ...fsrs, lastReviewAt, lastReviewDay: studyDayOf(lastReviewAt), dueAt: fsrs.dueAt - (fsrs.lastReviewAt - lastReviewAt) } };
}

/**
 * Moves every record dated later than now back, and works out again the cards those answers belong to. One
 * transaction: interrupted, nothing has changed, and run again, nothing is left to do. No answer is removed. Returns
 * whether there was anything to repair.
 */
export async function repairFutureRecords(db: AppDatabase, now: number): Promise<boolean> {
  return db.transaction('rw', db.tables, async () => {
    if (!(await findFutureRecords(db, now))) return false;
    const [logs, lastLog, words, cards, collections, members, sources, meta] = await Promise.all([
      db.reviewLogs.where('at').above(now).toArray(),
      db.reviewLogs.where('at').belowOrEqual(now).last(),
      db.words.toArray(),
      db.cards.toArray(),
      db.collections.toArray(),
      db.collectionMembers.toArray(),
      db.sources.toArray(),
      db.meta.toArray(),
    ]);
    const valueOf = (key: string) => meta.find((entry) => entry.key === key)?.value;
    const storedGoals = valueOf(GOAL_HISTORY_KEY);
    const goals = goalHistoryFrom(storedGoals);
    const onboarding = valueOf(ONBOARDING_KEY) as { at?: unknown } | undefined;

    // When a card is due lies ahead as it should. Only a card never answered is due from the moment it was made.
    const momentOf = ({ fsrs }: Card) => fsrs.lastReviewAt ?? fsrs.dueAt;
    const moments = [
      ...logs.map((log) => log.at),
      lastLog?.at,
      ...words.flatMap((word) => [word.createdAt, word.updatedAt, word.favoritedAt]),
      ...cards.map(momentOf),
      ...collections.map((collection) => collection.createdAt),
      ...members.map((member) => member.addedAt),
      ...sources.map((source) => source.importedAt),
      ...goals.map((goal) => goal.at),
      onboarding?.at,
      valueOf('lastBackupAt'),
      valueOf('unsavedSince'),
    ].filter((moment): moment is number => typeof moment === 'number');
    const moved = movedBack(moments.filter((moment) => moment > now), moments.reduce((latest, moment) => (moment <= now && moment > latest ? moment : latest), 0), now);
    const at = <T extends number | null>(moment: T): T => (moment === null ? moment : ((moved.get(moment) ?? moment) as T));

    const repairLog = (log: ReviewLog): ReviewLog => {
      if (!moved.has(log.at)) return log;
      const time = at(log.at);
      return log.mode === 'scheduled' ? { ...log, at: time, day: studyDayOf(time) } : { ...log, at: time };
    };

    // The cards those answers belong to.
    const answered = new Set(logs.filter((log) => log.mode !== 'practice').map((log) => `${log.wordId}/${log.track}`));
    const affected = cards.filter((card) => moved.has(momentOf(card)) || answered.has(`${card.wordId}/${card.track}`));
    const histories = new Map<string, ReviewLog[]>();
    for (const log of await db.reviewLogs.where('wordId').anyOf([...new Set(affected.map((card) => card.wordId))]).toArray()) {
      const key = `${log.wordId}/${log.track}`;
      histories.set(key, [...(histories.get(key) ?? []), log]);
    }
    const repairCard = (card: Card): Promise<Card> => {
      const history = histories.get(`${card.wordId}/${card.track}`) ?? [];
      return cardAfterMove(card, history, history.map(repairLog), at);
    };
    // The scheduler is no part of the database, so the transaction is kept open while it works.
    const repaired = await Dexie.waitFor((async () => {
      const done: Card[] = [];
      for (const card of affected) done.push(await repairCard(card));
      return done;
    })());

    const isMoved = (...times: (number | null)[]) => times.some((time) => time !== null && moved.has(time));
    await db.reviewLogs.bulkPut(logs.map(repairLog));
    await db.cards.bulkPut(repaired);
    await db.words.bulkPut(words.filter((word) => isMoved(word.createdAt, word.updatedAt, word.favoritedAt)).map((word) => ({ ...word, createdAt: at(word.createdAt), updatedAt: at(word.updatedAt), favoritedAt: at(word.favoritedAt) })));
    await db.collections.bulkPut(collections.filter((collection) => isMoved(collection.createdAt)).map((collection) => ({ ...collection, createdAt: at(collection.createdAt) })));
    await db.collectionMembers.bulkPut(members.filter((member) => isMoved(member.addedAt)).map((member) => ({ ...member, addedAt: at(member.addedAt) })));
    await db.sources.bulkPut(sources.filter((source) => isMoved(source.importedAt)).map((source) => ({ ...source, importedAt: at(source.importedAt) })));

    // An entry this version cannot read is left alone rather than lost.
    if (goals.some((goal) => moved.has(goal.at)) && (storedGoals as unknown[]).length === goals.length) {
      const inTime = [...goals].sort((a, b) => a.at - b.at);
      await db.meta.put({ key: GOAL_HISTORY_KEY, value: inTime.reduce<typeof goals>((history, goal) => withGoal(history, at(goal.at), goal.target, moved.has(goal.at) ? studyDayOf(at(goal.at)) : goal.day), []) });
    }
    if (typeof onboarding?.at === 'number' && moved.has(onboarding.at)) await db.meta.put({ key: ONBOARDING_KEY, value: { ...onboarding, at: at(onboarding.at) } });
    for (const key of ['lastBackupAt', 'unsavedSince']) {
      const time = valueOf(key);
      if (typeof time === 'number' && moved.has(time)) await db.meta.put({ key, value: at(time) });
    }
    await noteUnsaved(db, now);
    return true;
  });
}
