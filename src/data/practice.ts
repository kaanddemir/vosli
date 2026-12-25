import type { Issue } from '../core/issues';
import { openIssues, variantsIn } from '../core/issues';
import { findDifficult, questionableIssues } from '../core/practice/selection';
import type { Validate } from '../core/validation';
import { readDismissals } from './dismissals';
import { checkSignature, readCheckedFlags, saveCheckedFlags } from './flaggedCache';
import type { AppDatabase } from './db';
import { listActiveWords, listGroupSummaries, type GroupSummary } from './repository';
import type { GroupMember, LearningLanguage, ReviewLog, Word } from './types';

/** Everything a practice round is chosen from, read once when the round is set up. */
export interface PracticeData {
  words: Word[];
  groups: GroupSummary[];
  members: GroupMember[];
  history: ReviewLog[];
  difficult: ReadonlySet<string>;
  /** Open dictionary warnings by word. Accepted ones are gone, and only doubts about the text count. */
  flagged: ReadonlyMap<string, Issue[]>;
  /** The dictionary's check, or null when it is not at hand. */
  validate: Validate | null;
}

const validationOf = (word: Word, validate: Validate) => validate(word.lemma, word.article ?? '', word.meanings.map((meaning) => meaning.text).join(', '));

/** The American or British spellings that also count as this word. None without the dictionary, or in German. */
export const variantsOf = (word: Word, validate: Validate | null): readonly string[] => (validate ? variantsIn(validationOf(word, validate)) : []);

/**
 * Whether typed text one letter away from the word is itself a word of the language: Maus for Haus is a mix-up, Hsus
 * a slip. Another form of the same word is no other word, and a compound the dictionary only guesses at proves nothing.
 */
export function isAnotherWord(word: Pick<Word, 'lemma'>, typed: string, validate: Validate | null): boolean {
  if (!validate) return false;
  const text = typed.trim().replace(/^(der|die|das)\s+/iu, '');
  const { status, issues, note } = validate(text, '', '');
  if (note?.kind === 'compound' || (note?.kind === 'inflected' && note.of === word.lemma)) return false;
  if (status === 'verified' || status === 'multiple') return true;
  return issues.some((issue) => issue.code.startsWith('article_') || (issue.code === 'capitalization' && issue.suggestions.every((offer) => offer.german !== word.lemma)));
}

/** The open warnings that doubt the word's own text. No dictionary means no doubts. */
export function issuesOfWord(word: Word, validate: Validate | null, dismissed: ReadonlySet<string>): Issue[] {
  if (!validate) return [];
  return questionableIssues(openIssues(validationOf(word, validate), word.lemma, word.article ?? '', dismissed, word.language));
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
  const [words, groups, allMembers, allHistory, dismissed] = await Promise.all([listActiveWords(db, language), listGroupSummaries(db, language), db.groupMembers.toArray(), db.reviewLogs.orderBy('seq').toArray(), readDismissals(db)]);
  const own = new Set(words.map((word) => word.id));
  const members = allMembers.filter((member) => own.has(member.wordId));
  const history = allHistory.filter((entry) => own.has(entry.wordId));
  return { words, groups, members, history, difficult: findDifficult(history), flagged: flagsFor(words, validate, dismissed, language).flagged, validate };
}
