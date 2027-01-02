import { isAnswerResult } from '../core/practice/answers';
import { isGrade, isSupportedState, type FsrsState } from '../core/scheduling/fsrs';
import { ALL_ARTICLES, hasArticles, isLearningLanguage, type LearningLanguage } from '../core/languages/capabilities';
import { identityKey, normalizeText } from '../core/identity';
import { isStorableText, isStorableWord, STORED_NAME_MAX } from '../core/limits';
import { canonicalId, hasBrokenText, isMoment, isPlace, isRecordId, repairText } from '../core/records';
import { canBeStudyDayOf } from '../core/studyDay';
import { isPartOfSpeech, posFor } from '../core/vocabulary';
import { DISMISSALS_KEY } from './dismissals';
import { DAILY_GOAL_KEY, GOAL_HISTORY_KEY, isOnboarding, LEARNING_LANGUAGE_KEY, ONBOARDING_KEY } from './learningMeta';
import { TABLE_NAMES, type TableName } from './schema';
import type { Word } from './types';
import { LAST_BACKUP_KEY, UNSAVED_KEY } from './unsaved';

/**
 * What the records of a backup must look like, and how they must fit together. `canonicalTables` first writes the same
 * content in the one way the app does; the checks after it change nothing.
 */

type BackupErrorCode = 'not_json' | 'not_a_backup' | 'unknown_format' | 'unknown_field' | 'too_large' | 'invalid_record' | 'invalid_date' | 'invalid_review' | 'broken_reference' | 'duplicate_key' | 'invalid_language' | 'language_mismatch';

export interface BackupError {
  code: BackupErrorCode;
  detail: string;
}

export type Row = Record<string, unknown>;
export const isObject = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const metaValue = (rows: readonly Row[], key: string): unknown => rows.find((row) => row.key === key)?.value;

const isString = (value: unknown): value is string => typeof value === 'string';
const isNullableNumber = (value: unknown) => value === null || isNumber(value);
const isNullableString = (value: unknown) => value === null || isString(value);
/** A mark is there or it is not. */
const isMark = (value: unknown) => value === undefined || value === true;
/** Which scheduler wrote it. Any name is kept, a later one too. */
const isVersion = (value: unknown) => isString(value) && value !== '' && value.length <= STORED_NAME_MAX && !hasBrokenText(value);
const isOneOf = (values: readonly unknown[]) => (value: unknown) => values.includes(value);

const isTrack = isOneOf(['to_meaning', 'to_word', 'article']);
const isArticle = isOneOf([null, ...ALL_ARTICLES]);
const isCollectionKind = isOneOf(['pdf', 'custom']);

const isFilled = (value: unknown) => isString(value) && normalizeText(value) !== '';

/** Answers and schedules hold what the format names and nothing else, so nothing about the learner slips in unseen. */
const hasOnly = (row: Row, fields: ReadonlySet<string>) => Object.keys(row).every((key) => fields.has(key));
const FSRS_FIELDS: ReadonlySet<string> = new Set(['stability', 'difficulty', 'state', 'learningStep', 'dueAt', 'lastReviewAt', 'lastReviewDay']);
const PRACTICE_FIELDS: ReadonlySet<string> = new Set(['id', 'mode', 'wordId', 'track', 'at', 'result', 'hinted', 'retry']);
const RESET_FIELDS: ReadonlySet<string> = new Set(['id', 'mode', 'wordId', 'track', 'at']);
const SCHEDULED_FIELDS: ReadonlySet<string> = new Set([...PRACTICE_FIELDS, 'grade', 'day', 'wasNew', 'schedulerVersion']);

const EXTRACTED_FIELDS: ReadonlySet<string> = new Set(['term', 'article', 'meaning']);

/** What each record of the other tables may hold. Anything else would be kept unseen, and never reach another device. */
const FIELDS: Partial<Record<TableName, ReadonlySet<string>>> = {
  words: new Set(['id', 'language', 'identityKey', 'term', 'article', 'pos', 'plural', 'meanings', 'senseTag', 'favoritedAt', 'createdAt', 'updatedAt']),
  cards: new Set(['wordId', 'track', 'fsrs', 'schedulerVersion']),
  collections: new Set(['id', 'language', 'kind', 'name', 'position', 'sourceId', 'createdAt']),
  collectionMembers: new Set(['collectionId', 'wordId', 'addedAt']),
  sources: new Set(['id', 'language', 'fileName', 'fileHash', 'importedAt']),
  importRows: new Set(['sourceId', 'page', 'rowIndex', 'wordId', 'extracted']),
  meta: new Set(['key', 'value']),
};
/** The settings and notes the app reads. */
const META_KEYS: ReadonlySet<string> = new Set([LEARNING_LANGUAGE_KEY, ONBOARDING_KEY, DAILY_GOAL_KEY, GOAL_HISTORY_KEY, DISMISSALS_KEY, LAST_BACKUP_KEY, UNSAVED_KEY]);

/** Holds a field or a setting this version does not know. */
function hasUnknown(table: TableName, row: Row): boolean {
  const fields = FIELDS[table];
  if (fields && !hasOnly(row, fields)) return true;
  if (table === 'importRows' && isObject(row.extracted)) return !hasOnly(row.extracted, EXTRACTED_FIELDS);
  return table === 'meta' && isString(row.key) && !META_KEYS.has(row.key);
}

/** Whether a record that already has the right shape is within what one may hold. */
function fits(table: TableName, row: Row): boolean {
  switch (table) {
    case 'words':
      return isStorableWord(row as unknown as Word);
    case 'collections':
      return isStorableText(row.name as string);
    case 'sources':
      return isStorableText(row.fileName as string) && (row.fileHash as string).length <= STORED_NAME_MAX;
    case 'importRows':
      return row.extracted === undefined || Object.values(row.extracted as Row).every((text) => isStorableText(text as string));
    default:
      return true;
  }
}

function isFsrsState(value: unknown): boolean {
  if (!isObject(value) || !hasOnly(value, FSRS_FIELDS)) return false;
  const numbers = [value.stability, value.difficulty, value.state, value.learningStep, value.dueAt];
  return numbers.every(isNumber) && isNullableNumber(value.lastReviewAt) && isNullableNumber(value.lastReviewDay);
}

/** What the source said about a row the learner corrected, by which the same row is known again. */
const isExtracted = (value: unknown): boolean => value === undefined || (isObject(value) && [value.term, value.article, value.meaning].every(isString));

function isLog(r: Row): boolean {
  if (!isNumber(r.at) || ![r.id, r.wordId].every(isRecordId) || !isTrack(r.track)) return false;
  if (r.mode === 'reset') return hasOnly(r, RESET_FIELDS);
  const base = isString(r.result) && [r.hinted, r.retry].every(isMark);
  if (r.mode === 'practice') return base && hasOnly(r, PRACTICE_FIELDS);
  return base && r.mode === 'scheduled' && hasOnly(r, SCHEDULED_FIELDS) && isString(r.grade) && isNumber(r.day) && isMark(r.wasNew) && isVersion(r.schedulerVersion);
}

const ID_FIELDS = ['id', 'wordId', 'collectionId', 'sourceId'] as const;

/**
 * The same content, written the one way the app writes it: ids in small letters, wherever they are named; what is
 * worked out from a word, its identity and part of speech, worked out again; and a mark in place of broken characters.
 * Returns how many records had any, which the learner is told before a restore. Records that become one by this are not
 * merged: the checks find them. Changes the tables it is given, which nobody else holds. Anything unknown stays as it
 * is for the checks to refuse.
 */
export function canonicalTables(tables: Row): number {
  let marked = 0;
  for (const name of TABLE_NAMES) {
    const rows = tables[name];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!isObject(row)) continue;
      let broken = false;
      const text = (value: unknown): unknown => {
        if (typeof value !== 'string' || !hasBrokenText(value)) return value;
        broken = true;
        return repairText(value);
      };
      for (const field of ID_FIELDS) if (isString(row[field])) row[field] = canonicalId(row[field]);
      if (name === 'words') {
        for (const field of ['term', 'plural', 'senseTag']) row[field] = text(row[field]);
        if (Array.isArray(row.meanings)) row.meanings = row.meanings.map(text);
        if (isString(row.term) && isArticle(row.article) && isNullableString(row.senseTag)) {
          const article = row.article as string | null;
          if (isString(row.identityKey)) row.identityKey = identityKey(row.term, article, row.senseTag as string | null);
          if (isString(row.pos) && !isPartOfSpeech(row.pos)) row.pos = posFor(row.term, article);
        }
      } else if (name === 'collections') row.name = text(row.name);
      else if (name === 'sources') row.fileName = text(row.fileName);
      else if (name === 'importRows' && isObject(row.extracted)) row.extracted = Object.fromEntries(Object.entries(row.extracted).map(([key, value]) => [key, text(value)]));
      else if (name === 'meta' && row.key === 'dictionaryDismissals' && Array.isArray(row.value)) row.value = row.value.map(text);
      if (broken) marked++;
    }
  }
  return marked;
}

/** The shape each table's records need. A learning language is checked apart, with its own message. */
const VALID: Readonly<Record<TableName, (row: Row) => boolean>> = {
  words: (r) =>
    isRecordId(r.id) &&
    [r.identityKey, r.term].every(isString) &&
    isFilled(r.term) &&
    isPartOfSpeech(r.pos) &&
    isArticle(r.article) &&
    Array.isArray(r.meanings) &&
    r.meanings.every(isFilled) &&
    [r.plural, r.senseTag].every(isNullableString) &&
    isNullableNumber(r.favoritedAt) &&
    [r.createdAt, r.updatedAt].every(isNumber),
  cards: (r) => isRecordId(r.wordId) && isTrack(r.track) && isFsrsState(r.fsrs) && isVersion(r.schedulerVersion),
  reviewLogs: isLog,
  // A PDF collection is found again by its source, and no other has one.
  collections: (r) => isRecordId(r.id) && isFilled(r.name) && isCollectionKind(r.kind) && isPlace(r.position) && isNumber(r.createdAt) && (r.kind === 'pdf' ? isRecordId(r.sourceId) : r.sourceId === null),
  collectionMembers: (r) => [r.collectionId, r.wordId].every(isRecordId) && isNumber(r.addedAt),
  sources: (r) => isRecordId(r.id) && isString(r.fileName) && isString(r.fileHash) && !hasBrokenText(r.fileHash) && isNumber(r.importedAt),
  importRows: (r) => [r.sourceId, r.wordId].every(isRecordId) && [r.page, r.rowIndex].every(isPlace) && isExtracted(r.extracted),
  meta: (r) => isString(r.key),
};

const fsrsTimes = (value: unknown): unknown[] => {
  const { dueAt, lastReviewAt } = value as Row;
  return [dueAt, lastReviewAt];
};

/** The moments in a record that already has the right shape. Null is one that never happened. */
function timesOf(table: TableName, row: Row): unknown[] {
  switch (table) {
    case 'words':
      return [row.createdAt, row.updatedAt, row.favoritedAt];
    case 'cards':
      return fsrsTimes(row.fsrs);
    case 'reviewLogs':
      return [row.at];
    case 'collections':
      return [row.createdAt];
    case 'collectionMembers':
      return [row.addedAt];
    case 'sources':
      return [row.importedAt];
    case 'meta':
      return metaTimes(row);
    default:
      return [];
  }
}

/** Anything in meta the app would not read as a time stays its own matter, as when it is read from the database. */
function metaTimes({ key, value }: Row): unknown[] {
  if (key === LAST_BACKUP_KEY || key === UNSAVED_KEY) return isNumber(value) ? [value] : [];
  if (key === ONBOARDING_KEY) return isOnboarding(value) ? [value.at] : [];
  if (key === GOAL_HISTORY_KEY && Array.isArray(value)) return value.map((entry) => (isObject(entry) ? entry.at : null)).filter(isNumber);
  return [];
}

/** Whether a record that already has the right shape holds only answers, grades and schedules the app knows. */
function isKnownReview(table: TableName, row: Row): boolean {
  if (table === 'cards') return isSupportedState(row.fsrs as FsrsState);
  if (table !== 'reviewLogs') return true;
  return row.mode === 'reset' || (isAnswerResult(row.result) && (row.mode === 'practice' || (isGrade(row.grade) && canBeStudyDayOf(row.day as number, row.at as number))));
}

/** The tables whose records belong to one learning language. Everything else follows them through its links. */
const OWNED: ReadonlySet<TableName> = new Set<TableName>(['words', 'collections', 'sources']);

const importRowKey = (row: Row) => `${String(row.sourceId)}/${String(row.page)}/${String(row.rowIndex)}/${String(row.wordId)}`;

/** The keys that must be unique in a table, as the database enforces them. */
function keysOf(table: TableName, row: Row): string[] {
  switch (table) {
    case 'words':
      return [`id:${String(row.id)}`, `identity:${String(row.language)}|${String(row.identityKey)}`];
    case 'sources':
      return [`id:${String(row.id)}`, `hash:${String(row.language)}|${String(row.fileHash)}`];
    case 'cards':
      return [`${String(row.wordId)}/${String(row.track)}`];
    case 'collectionMembers':
      return [`${String(row.collectionId)}/${String(row.wordId)}`];
    case 'importRows':
      return [importRowKey(row)];
    case 'meta':
      return [String(row.key)];
    default:
      return [String(row.id)];
  }
}

/** What is wrong with the records by themselves. A table that is not there is an error too. */
export function recordErrors(tables: Row): BackupError[] {
  const errors: BackupError[] = [];
  for (const name of TABLE_NAMES) {
    const rows = tables[name];
    if (!Array.isArray(rows)) {
      errors.push({ code: 'invalid_record', detail: name });
      continue;
    }
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      if (isObject(row) && hasUnknown(name, row)) {
        errors.push({ code: 'unknown_field', detail: `${name}[${index}]` });
        return;
      }
      if (!isObject(row) || !VALID[name](row)) {
        errors.push({ code: 'invalid_record', detail: `${name}[${index}]` });
        return;
      }
      if (!fits(name, row)) {
        errors.push({ code: 'too_large', detail: `${name}[${index}]` });
        return;
      }
      if (!timesOf(name, row).every((time) => time === null || isMoment(time))) {
        errors.push({ code: 'invalid_date', detail: `${name}[${index}]` });
        return;
      }
      if (!isKnownReview(name, row)) {
        errors.push({ code: 'invalid_review', detail: `${name}[${index}]` });
        return;
      }
      if (OWNED.has(name) && !isLearningLanguage(row.language)) {
        errors.push({ code: 'invalid_language', detail: `${name}[${index}]` });
        return;
      }
      for (const key of keysOf(name, row)) {
        if (seen.has(key)) errors.push({ code: 'duplicate_key', detail: `${name}: ${key}` });
        seen.add(key);
      }
    });
  }
  return errors;
}

/** What every backup says about the device it came from. */
function deviceErrors(meta: readonly Row[]): BackupError[] {
  const errors: BackupError[] = [];
  if (!isLearningLanguage(metaValue(meta, LEARNING_LANGUAGE_KEY))) errors.push({ code: 'invalid_language', detail: `meta: ${LEARNING_LANGUAGE_KEY}` });
  const onboarding = metaValue(meta, ONBOARDING_KEY);
  if (onboarding !== undefined && !isOnboarding(onboarding)) errors.push({ code: 'invalid_record', detail: `meta: ${ONBOARDING_KEY}` });
  return errors;
}

/** Every link must point at a record that exists, of the same language. */
export function linkErrors(tables: Record<Exclude<TableName, 'meta'>, readonly Row[]>): BackupError[] {
  const errors: BackupError[] = [];
  const languageOf = (rows: readonly Row[]) => new Map(rows.map((row) => [row.id, row.language as LearningLanguage]));
  const words = languageOf(tables.words);
  const collections = languageOf(tables.collections);
  const sources = languageOf(tables.sources);
  const exists = (name: string, ok: boolean, detail: unknown) => {
    if (!ok) errors.push({ code: 'broken_reference', detail: `${name}: ${String(detail)}` });
    return ok;
  };
  const same = (name: string, a: LearningLanguage | undefined, b: LearningLanguage | undefined, detail: unknown) => {
    if (a !== b) errors.push({ code: 'language_mismatch', detail: `${name}: ${String(detail)}` });
  };

  // Articles, and the skill of choosing one, belong only to words of a language that has them.
  for (const r of tables.words) if (r.article !== null && !hasArticles(r.language as LearningLanguage)) errors.push({ code: 'language_mismatch', detail: `words: ${String(r.id)}` });
  for (const name of ['cards', 'reviewLogs'] as const) {
    for (const r of tables[name]) {
      const language = words.get(r.wordId);
      if (exists(name, language !== undefined, r.wordId) && r.track === 'article' && !hasArticles(language!)) errors.push({ code: 'language_mismatch', detail: `${name}: ${String(r.wordId)}` });
    }
  }
  for (const r of tables.collectionMembers) {
    const collection = exists('collectionMembers', collections.has(r.collectionId), r.collectionId);
    const word = exists('collectionMembers', words.has(r.wordId), r.wordId);
    if (collection && word) same('collectionMembers', collections.get(r.collectionId), words.get(r.wordId), `${String(r.collectionId)}/${String(r.wordId)}`);
  }
  for (const r of tables.collections) {
    if (r.sourceId !== null && exists('collections', sources.has(r.sourceId), r.sourceId)) same('collections', r.language as LearningLanguage, sources.get(r.sourceId), r.id);
  }
  for (const r of tables.importRows) {
    const source = exists('importRows', sources.has(r.sourceId), r.sourceId);
    const word = exists('importRows', words.has(r.wordId), r.wordId);
    if (source && word) same('importRows', sources.get(r.sourceId), words.get(r.wordId), importRowKey(r));
  }
  return errors;
}

/** Everything wrong with a backup's tables: the records first, then the links between them. */
export function backupErrors(tables: Row): BackupError[] {
  const errors = recordErrors(tables);
  if (errors.length) return errors;
  const checked = tables as Record<TableName, Row[]>;
  return [...deviceErrors(checked.meta), ...linkErrors(checked)];
}
