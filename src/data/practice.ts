import { openIssues, variantsIn, type Issue, type Validate } from '../core/issues';
import { articleBefore } from '../core/articles';
import { articlesOf } from '../core/languages/capabilities';
import { findDifficult, questionableIssues } from '../core/practice/selection';
import { readDismissals } from './dismissals';
import { checkSignature, readCheckedFlags, saveCheckedFlags } from './flaggedCache';
import type { AppDatabase } from './db';
import { listWords, listCollectionSummaries, type CollectionSummary } from './repository';
import type { AnswerLog, CollectionMember, LearningLanguage, Word } from './types';

/** Everything a practice round is chosen from, read once when the round is set up. */
export interface PracticeData {
  words: Word[];
  collections: CollectionSummary[];
  members: CollectionMember[];
  /** Answers only: a card starting over is none. */
  history: AnswerLog[];
  difficult: ReadonlySet<string>;
  /** Open dictionary warnings by word. Accepted ones are gone, and only doubts about the text count. */
  flagged: ReadonlyMap<string, Issue[]>;
  /** The dictionary's check, or null when it is not at hand. */
  validate: Validate | null;
}

const validationOf = (word: Word, validate: Validate) => validate(word.term, word.article ?? '', word.meanings.join(', '));

/** The American or British spellings that also count as this word. None without the dictionary, or in German. */
export const variantsOf = (word: Word, validate: Validate | null): readonly string[] => (validate ? variantsIn(validationOf(word, validate)) : []);

/**
 * Whether typed text one letter away from the word is itself a word of the language: Maus for Haus is a mix-up, Hsus
 * a slip. Another form of the same word is no other word, and a compound the dictionary only guesses at proves nothing.
 */
export function isAnotherWord(word: Pick<Word, 'term' | 'language'>, typed: string, validate: Validate | null): boolean {
  if (!validate) return false;
  const text = articleBefore(typed.trim(), articlesOf(word.language))?.term ?? typed.trim();
  const { status, issues, note } = validate(text, '', '');
  if (note?.kind === 'compound' || (note?.kind === 'inflected' && note.of === word.term)) return false;
  if (status === 'verified' || status === 'multiple') return true;
  return issues.some((issue) => issue.code.startsWith('article_') || (issue.code === 'capitalization' && issue.suggestions.every((offer) => offer.term !== word.term)));
}

/** The open warnings that doubt the word's own text. No dictionary means no doubts. */
export function issuesOfWord(word: Word, validate: Validate | null, dismissed: ReadonlySet<string>): Issue[] {
  if (!validate) return [];
  return questionableIssues(openIssues(validationOf(word, validate), word.term, word.article ?? '', dismissed, word.language));
}

interface FlagCheck {
  flagged: ReadonlyMap<string, Issue[]>;
  /** False when nobody knows yet: no dictionary at hand, and no earlier answer for exactly this text. */
  checked: boolean;
}

/**
 * Which words have open warnings. An earlier answer is reused only for exactly the same words,
 * accepted warnings and app build, so a stored result can save the wait but never be out of date.
 */
export function flagsFor(words: readonly Word[], validate: Validate | null, dismissed: ReadonlySet<string>, language: LearningLanguage): FlagCheck {
  const signature = checkSignature(words, dismissed);
  if (!validate) {
    const stored = readCheckedFlags(language, signature);
    return stored ? { flagged: stored, checked: true } : { flagged: new Map(), checked: false };
  }
  const flagged = new Map<string, Issue[]>();
  for (const word of words) {
    const issues = issuesOfWord(word, validate, dismissed);
    if (issues.length) flagged.set(word.id, issues);
  }
  saveCheckedFlags(language, signature, flagged);
  return { flagged, checked: true };
}

/** One learning language's words, collections and history, checked by that language's dictionary. Another language's never enter a round. */
export async function loadPracticeData(db: AppDatabase, validate: Validate | null, language: LearningLanguage): Promise<PracticeData> {
  const [words, collections, allMembers, allHistory, dismissed] = await Promise.all([listWords(db, language), listCollectionSummaries(db, language), db.collectionMembers.toArray(), db.reviewLogs.orderBy('at').toArray(), readDismissals(db)]);
  const own = new Set(words.map((word) => word.id));
  const members = allMembers.filter((member) => own.has(member.wordId));
  const history = allHistory.filter((entry): entry is AnswerLog => entry.mode !== 'reset' && own.has(entry.wordId));
  return { words, collections, members, history, difficult: findDifficult(history), flagged: flagsFor(words, validate, dismissed, language).flagged, validate };
}
