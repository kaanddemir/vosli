import type { FsrsState } from '../core/scheduling/fsrs';
import type { Article } from '../core/identity';
import type { AnswerResult, Track } from '../core/practice/answers';
import type { PartOfSpeech } from '../core/vocabulary';

import type { LearningLanguage } from '../core/languages/capabilities';

export type { AnswerResult, LearningLanguage, PartOfSpeech, Track };
export type CollectionKind = 'pdf' | 'custom';

export interface Word {
  id: string;
  /** The workspace the word belongs to. Its identity is unique within it, never across languages. */
  language: LearningLanguage;
  identityKey: string;
  term: string;
  article: Article | null;
  pos: PartOfSpeech;
  plural: string | null;
  meanings: string[];
  senseTag: string | null;
  favoritedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Scheduled state for one skill of one word. Created on first scheduled answer, never linked to a collection, so importing or moving a word cannot change it. */
export interface Card {
  wordId: string;
  track: Track;
  fsrs: FsrsState;
  schedulerVersion: string;
}

interface LogBase {
  id: string;
  wordId: string;
  track: Track;
  /** The moment it happened, the same everywhere. */
  at: number;
}

interface AnswerBase extends LogBase {
  result: AnswerResult;
  /** A hint was shown first. */
  hinted?: true;
  /** Asked again in the same session or round, after the answer had been shown: not a fresh recall. */
  retry?: true;
}

export interface ScheduledLog extends AnswerBase {
  mode: 'scheduled';
  grade: 'again' | 'hard' | 'good';
  /** The study day it counted for where it was answered. */
  day: number;
  /** The card had never been answered, or had started over. */
  wasNew?: true;
  /** Which scheduler took this answer, so a card can be worked out again as it was. */
  schedulerVersion: string;
}

/** A Free Practice attempt: history only, with no scheduling fields. */
export interface PracticeLog extends AnswerBase {
  mode: 'practice';
}

/**
 * An edit made the old answers of this skill worthless, so its card started over. Not an answer: it is never counted
 * or shown, and only says where the history of the card now begins. It is later than every answer it sets aside, and
 * earlier than every one that follows.
 */
export interface ResetLog extends LogBase {
  mode: 'reset';
}

export type AnswerLog = ScheduledLog | PracticeLog;
export type ReviewLog = AnswerLog | ResetLog;

export interface Collection {
  id: string;
  /** A collection holds words of its own language only. */
  language: LearningLanguage;
  kind: CollectionKind;
  name: string;
  /** Where the learner's lists show it: the higher, the later. */
  position: number;
  sourceId: string | null;
  createdAt: number;
}

export interface CollectionMember {
  collectionId: string;
  wordId: string;
  addedAt: number;
}

export interface Source {
  id: string;
  /** The same file imported into two languages is two sources, so neither import can link to the other's words. */
  language: LearningLanguage;
  fileName: string;
  fileHash: string;
  importedAt: number;
}

/** One row of a source and the word it became. Rows the learner left out are not kept. */
export interface ImportRow {
  sourceId: string;
  page: number;
  rowIndex: number;
  wordId: string;
  /** What the source itself said, kept when a person changed the row. */
  extracted?: { term: string; article: string; meaning: string };
}

export interface MetaEntry {
  key: string;
  value: unknown;
}

/** How the first-start choice was settled: made in the welcome, or come with a backup. Its presence means it is. */
export interface Onboarding {
  via: 'welcome' | 'restore';
  at: number;
}
