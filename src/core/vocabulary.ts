import { parseArticle } from './articles';
import { identityKey, normalizeText, withoutPlaceholder, type Article } from './identity';
import { articlesOf, type LearningLanguage } from './languages/capabilities';
import { fieldLength, isStorableWord, MEANING_MAX, PLURAL_MAX, RECORD_BYTES_MAX, TERM_MAX } from './limits';
import { splitMeanings } from './meanings';
import { hasBrokenText } from './records';

const PARTS_OF_SPEECH = ['noun', 'verb', 'adjective', 'adverb', 'phrase', 'other'] as const;
export type PartOfSpeech = (typeof PARTS_OF_SPEECH)[number];
export const isPartOfSpeech = (value: unknown): value is PartOfSpeech => (PARTS_OF_SPEECH as readonly unknown[]).includes(value);

/** What a person or a parser supplies for one vocabulary entry. */
export interface WordDraft {
  term: string;
  article: Article | null;
  meanings: string[];
  plural: string | null;
}

/** An article proves a noun, and a known part of speech stays. Nothing else is guessed from spelling. */
export function posFor(term: string, article: Article | null, previous: PartOfSpeech | null = null): PartOfSpeech {
  if (article) return 'noun';
  if (previous && previous !== 'noun') return previous;
  return term.includes(' ') ? 'phrase' : 'other';
}

interface WordFields {
  identityKey: string;
  term: string;
  article: Article | null;
  pos: PartOfSpeech;
  plural: string | null;
  senseTag: string | null;
}

/** Everything derived from the draft. Identity fields of the stored record are never set here. */
export function fieldsFor(draft: WordDraft, senseTag: string | null, previousPos: PartOfSpeech | null = null): WordFields {
  const term = normalizeText(draft.term);
  return {
    identityKey: identityKey(term, draft.article, senseTag),
    term,
    article: draft.article,
    pos: posFor(term, draft.article, previousPos),
    plural: draft.plural ? withoutPlaceholder(draft.plural) || null : null,
    senseTag,
  };
}

export type DraftError = 'term_missing' | 'meaning_missing' | 'article_invalid' | 'too_long' | 'too_large' | 'unreadable';

/** The text of a form or an imported row, as it was typed. */
export interface DraftText {
  term: string;
  article: string;
  meaning: string;
  plural: string;
}

/** What is wrong, and in which field, so it can be said beside it. */
export interface DraftProblem {
  field: keyof DraftText;
  error: DraftError;
  /** How long the text is, or the longest meaning, when that is what is wrong. */
  length?: number;
}


/** Control and private-use characters, a replacement mark or broken text: what a source failed to decode. */
const UNREADABLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/u;
export const hasUnreadableText = (text: string): boolean => UNREADABLE.test(text) || hasBrokenText(text);

/**
 * Everything wrong with a draft. `before` is what an edit began with: a text above the writing limit that is already
 * stored, from a backup or joined meanings, stays valid until it is changed.
 */
export function checkDraft({ term, article, meaning, plural }: DraftText, language: LearningLanguage, before?: DraftText): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const limit = (field: 'term' | 'plural', text: string, max: number) => {
    const length = fieldLength(text);
    if (length > max && (!before || normalizeText(text) !== normalizeText(before[field]))) problems.push({ field, error: 'too_long', length });
  };

  if (!normalizeText(term)) problems.push({ field: 'term', error: 'term_missing' });
  if (parseArticle(article, articlesOf(language)) === undefined) problems.push({ field: 'article', error: 'article_invalid' });
  limit('term', term, TERM_MAX);

  // More text than any record holds is not worth taking apart.
  if (meaning.length > RECORD_BYTES_MAX) problems.push({ field: 'meaning', error: 'too_large' });
  else {
    const meanings = splitMeanings(meaning, language);
    const long = meanings.filter((text) => text.length > MEANING_MAX);
    const stored = new Set(before && long.length ? splitMeanings(before.meaning, language) : []);
    const length = long.reduce((longest, text) => (stored.has(text) ? longest : Math.max(longest, text.length)), 0);
    if (meanings.length === 0) problems.push({ field: 'meaning', error: 'meaning_missing' });
    else if (length) problems.push({ field: 'meaning', error: 'too_long', length });
    else if (!isStorableWord({ identityKey: term.slice(0, TERM_MAX), term: term.slice(0, TERM_MAX), plural: plural.slice(0, PLURAL_MAX), senseTag: null, meanings })) problems.push({ field: 'meaning', error: 'too_large' });
  }
  limit('plural', plural, PLURAL_MAX);

  for (const [field, text] of Object.entries({ term, article, meaning, plural }) as [keyof DraftText, string][]) if (hasUnreadableText(text)) problems.push({ field, error: 'unreadable' });
  return problems;
}

/** Only what is wrong, each once. */
export const validateFields = (term: string, article: string, meaning: string, plural: string, language: LearningLanguage): DraftError[] => [
  ...new Set(checkDraft({ term, article, meaning, plural }, language).map((problem) => problem.error)),
];
