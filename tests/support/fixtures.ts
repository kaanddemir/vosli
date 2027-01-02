import { identityKey, type Article } from '../../src/core/identity';
import type { FsrsState } from '../../src/core/scheduling/fsrs';
import { SCHEDULER_VERSION } from '../../src/core/scheduling/fsrs';
import type { Card, LearningLanguage, Word } from '../../src/data/types';

export const T0 = Date.UTC(2026, 0, 1, 9);

export function makeWord(id: string, term: string, article: Article | null, meaning: string, language: LearningLanguage = 'de'): Word {
  return {
    id,
    language,
    identityKey: identityKey(term, article),
    term,
    article,
    pos: article ? 'noun' : 'other',
    plural: null,
    meanings: [meaning],
    senseTag: null,
    favoritedAt: null,
    createdAt: T0,
    updatedAt: T0,
  };
}

/** A card never answered, as the scheduler makes it. */
export function makeFsrs(dueAt = T0): FsrsState {
  return { stability: 0, difficulty: 0, dueAt, lastReviewAt: null, lastReviewDay: null, state: 0, learningStep: 0 };
}

export function makeCard(wordId: string, track: Card['track'] = 'to_meaning', due = T0): Card {
  return { wordId, track, fsrs: makeFsrs(due), schedulerVersion: SCHEDULER_VERSION };
}

let counter = 0;
export const uniqueDbName = () => `test-${Date.now()}-${counter++}`;
