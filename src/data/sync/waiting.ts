import type { AppDatabase } from '../db';
import type { Waiting } from './outbox';

/** What did not go, with the name and the record by which the learner finds it. */
export interface WaitingPlace extends Waiting {
  wordId: string | null;
  collectionId: string | null;
}

/** Looks up where each belongs. An answer or a place in a collection has no name of its own, so its word gives one. */
export async function placesOf(db: AppDatabase, waiting: readonly Waiting[]): Promise<WaitingPlace[]> {
  return db.transaction('r', db.words, db.collections, db.reviewLogs, () =>
    Promise.all(waiting.map(async (entry) => {
      const { table, key, name } = entry;
      // collectionMembers: collection/word. importRows: source/page/row/word. cards: word/track.
      const parts = key.split('/');
      const id = table === 'words' ? key : table === 'collectionMembers' || table === 'importRows' ? parts.at(-1)! : table === 'cards' ? parts[0]! : table === 'reviewLogs' ? (await db.reviewLogs.get(key))?.wordId : undefined;
      const word = id ? await db.words.get(id) : undefined;
      const collection = table === 'collections' ? await db.collections.get(key) : undefined;
      return { ...entry, name: name || word?.term || '', wordId: word?.id ?? null, collectionId: collection?.id ?? null };
    })),
  );
}
