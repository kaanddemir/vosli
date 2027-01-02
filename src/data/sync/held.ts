import { newId } from '../../core/id';
import { identityKey } from '../../core/identity';
import { toldApart } from '../../core/sync/word';
import type { AppDatabase } from '../db';
import type { Card, Word } from '../types';
import { noteUnsaved } from '../unsaved';
import { HELD, heldKey, isHeld, type Held, type HeldCard, type HeldWord } from './records';

export const listHeld = async (db: AppDatabase): Promise<Held[]> => (await db.sync.where('key').startsWith(HELD).toArray()).filter(isHeld);

const heldWord = async (db: AppDatabase, wordId: string): Promise<HeldWord | null> => {
  const copy = (await db.sync.get(heldKey('words', wordId))) as Held | undefined;
  return copy?.why === 'deleted' ? copy : null;
};

/**
 * Writes a word that was deleted elsewhere again, with its history, as an addition that follows the deletion. Lists
 * and files that are gone since are left out. If its identity was given to another word meanwhile, both stay.
 */
export async function bringBack(db: AppDatabase, wordId: string, now = Date.now()): Promise<Word | null> {
  return db.transaction('rw', db.tables, async () => {
    const copy = await heldWord(db, wordId);
    if (!copy) return null;
    await db.sync.delete(copy.key);
    const existing = await db.words.get(wordId);
    if (existing) return existing;
    const taken = new Set((await db.words.where('language').equals(copy.word.language).toArray()).map((word) => word.identityKey));
    const word = taken.has(copy.word.identityKey) ? toldApart(copy.word, (key) => taken.has(key)) : { ...copy.word, identityKey: identityKey(copy.word.term, copy.word.article, copy.word.senseTag) };
    await db.words.add(word);
    await db.cards.bulkPut(copy.cards);
    // An answer may have come back already, for a word this one became on another device. It is not taken from there.
    const known = await db.reviewLogs.bulkGet(copy.reviewLogs.map((log) => log.id));
    await db.reviewLogs.bulkAdd(copy.reviewLogs.map((log, at) => (known[at] ? { ...log, id: newId() } : log)));
    const [lists, files] = [new Set(await db.collections.toCollection().primaryKeys()), new Set(await db.sources.toCollection().primaryKeys())];
    await db.collectionMembers.bulkPut(copy.members.filter((member) => lists.has(member.collectionId)));
    await db.importRows.bulkPut(copy.importRows.filter((row) => files.has(row.sourceId)));
    await noteUnsaved(db, now);
    return word;
  });
}

/** The learner agrees that the word goes. */
export async function letGo(db: AppDatabase, wordId: string): Promise<void> {
  await db.transaction('rw', db.sync, async () => {
    const copy = await heldWord(db, wordId);
    if (copy) await db.sync.delete(copy.key);
  });
}

/** This device's schedule, the account's, or the one that asks sooner, which never hides a word longer than either meant. */
export type CardChoice = 'device' | 'account' | 'sooner';

const sooner = (a: Card | null, b: Card | null): Card | null => (!a || !b ? (a ?? b) : b.fsrs.dueAt < a.fsrs.dueAt ? b : a);

/** Settles schedules that could not be reconciled, one or many by one choice. Every answer of both sides stays. */
export async function chooseCards(db: AppDatabase, keys: readonly string[], choice: CardChoice, now = Date.now()): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const key of keys) {
      const copy = (await db.sync.get(heldKey('cards', key))) as HeldCard | undefined;
      if (copy?.why !== 'card') continue;
      await db.sync.delete(copy.key);
      const [wordId, track] = key.split('/') as [string, Card['track']];
      if (!(await db.words.get(wordId))) continue;
      const mine = (await db.cards.get([wordId, track])) ?? null;
      const chosen = choice === 'device' ? mine : choice === 'account' ? copy.card : sooner(mine, copy.card);
      if (chosen && chosen !== mine) await db.cards.put(chosen);
      else if (!chosen && mine) await db.cards.delete([wordId, track]);
      await noteUnsaved(db, now);
    }
  });
}
