import { normalizeText, stripClosingPunctuation, type Article } from './identity';
import { parseArticle } from './articles';
import { rulesOf } from './languages';
import { ALL_ARTICLES, hasArticles, type LearningLanguage } from './languages/capabilities';
import { STORED_TEXT_MAX, RECORD_BYTES_MAX, textLength } from './limits';
import { MeaningSet, splitMeanings } from './meanings';
import { repairText } from './records';
import { validateFields, type DraftError } from './vocabulary';

/** An entry something can be compared with: a stored word, or an earlier row of the same import. */
export interface KnownEntry {
  ref: string;
  term: string;
  article: Article | null;
  meanings: string[];
}

type AmbiguityReason = 'meaning' | 'article' | 'article_missing' | 'case';

export type Classification =
  | { kind: 'new' }
  | { kind: 'existing'; entry: KnownEntry; newMeanings: string[] }
  | { kind: 'ambiguous'; reason: AmbiguityReason; candidates: KnownEntry[] };

const termKey = (term: string) => stripClosingPunctuation(term).toLowerCase();
const isCapitalized = (term: string) => term.charAt(0) !== term.charAt(0).toLowerCase();

type KnownIndex = Map<string, KnownEntry[]>;

export function indexKnown(entries: readonly KnownEntry[]): KnownIndex {
  const index: KnownIndex = new Map();
  for (const entry of entries) addKnown(index, entry);
  return index;
}

/** The meanings of an entry, ready to look others up in. Kept, since a word may be met in thousands of rows. */
const lookups = new WeakMap<KnownEntry, { count: number; set: MeaningSet }>();
function lookupOf(entry: KnownEntry): MeaningSet {
  const kept = lookups.get(entry);
  if (kept?.count === entry.meanings.length) return kept.set;
  const set = new MeaningSet(entry.meanings);
  lookups.set(entry, { count: entry.meanings.length, set });
  return set;
}

function absorbInto(entry: KnownEntry, meanings: readonly string[]): void {
  const set = lookupOf(entry);
  entry.meanings.push(...set.add(meanings));
  lookups.set(entry, { count: entry.meanings.length, set });
}

function addKnown(index: KnownIndex, entry: KnownEntry): void {
  const key = termKey(entry.term);
  const list = index.get(key);
  if (list) list.push(entry);
  else index.set(key, [entry]);
}

/** essen and das Essen: one has an article and a capital, the other neither. A real grammatical difference. */
function isVerbAndNoun(a: Pick<KnownEntry, 'term' | 'article'>, b: Pick<KnownEntry, 'term' | 'article'>): boolean {
  const pair = (noun: typeof a, other: typeof a) => noun.article !== null && isCapitalized(noun.term) && other.article === null && !isCapitalized(other.term);
  return pair(a, b) || pair(b, a);
}

/**
 * The one rule for whether an entry is new, the same as a known one, or needs a person.
 * Same spelling, article and a shared meaning is the same word. Same letters with any other
 * difference is never merged automatically, because it may be a real distinction or a typo.
 */
export function classifyEntry(term: string, article: Article | null, meanings: readonly string[], index: KnownIndex): Classification {
  const same = index.get(termKey(term)) ?? [];
  const spelled = stripClosingPunctuation(term);
  const exact = same.filter((entry) => stripClosingPunctuation(entry.term) === spelled && entry.article === article);

  if (exact.length) {
    const incoming = new MeaningSet(meanings);
    const match = exact.find((entry) => entry.meanings.some((meaning) => incoming.has(meaning)));
    if (!match) return { kind: 'ambiguous', reason: 'meaning', candidates: exact };
    return { kind: 'existing', entry: match, newMeanings: lookupOf(match).missing(meanings) };
  }

  const incoming = { term, article };
  const candidates = same.filter((entry) => !isVerbAndNoun(entry, incoming));
  if (candidates.length === 0) return { kind: 'new' };
  const differentArticle = article !== null && candidates.some((entry) => entry.article !== null && entry.article !== article);
  const missingArticle = candidates.some((entry) => (entry.article === null) !== (article === null));
  return { kind: 'ambiguous', reason: differentArticle ? 'article' : missingArticle ? 'article_missing' : 'case', candidates };
}

/** Choosing "separate" keeps both entries; any other choice is the ref of the entry to join. */
export const SEPARATE = 'separate';

/** One row on its way in. The same shape serves paste, CSV and PDF extraction. */
export interface ImportDraft {
  id: string;
  /** 0 when the source has no pages. */
  page: number;
  rowIndex: number;
  term: string;
  article: string;
  meaning: string;
  plural: string;
  flags: string[];
  excluded: boolean;
  choice: string | null;
  /** Someone changed the text; kept with the row's record of where it came from. */
  edited: boolean;
  /** Warnings someone looked at and accepted. */
  dismissed: readonly string[];
  /** What the source said, before anyone changed the row. */
  extracted: { term: string; article: string; meaning: string };
  /** The word this same row of this same file became last time. That earlier answer stands. */
  linked: string | null;
}

export type RowStatus =
  | { kind: 'excluded'; invalid: boolean }
  | { kind: 'invalid'; errors: DraftError[] }
  | { kind: 'new' }
  | { kind: 'existing'; entry: KnownEntry; newMeanings: string[]; inBatch: boolean }
  | { kind: 'ambiguous'; reason: AmbiguityReason; candidates: KnownEntry[]; choice: string | null; inBatch: boolean };

export interface ReviewedRow {
  draft: ImportDraft;
  status: RowStatus;
  term: string;
  article: Article | null;
  meanings: string[];
}

export const rowRef = (draftId: string): string => `row:${draftId}`;
const isRowRef = (ref: string) => ref.startsWith('row:');

/** Rows are judged in order, against stored words and against the rows before them. */
export function reviewRows(drafts: readonly ImportDraft[], stored: readonly KnownEntry[], language: LearningLanguage): ReviewedRow[] {
  const index = indexKnown(stored);
  const byRef = new Map(stored.map((entry) => [entry.ref, entry]));
  const batch = new Map<string, KnownEntry>();
  // A stored word met twice in one import counts once as saved and then as a repeat.
  const used = new Set<string>();
  const firstUse = (ref: string) => {
    const repeat = isRowRef(ref) || used.has(ref);
    used.add(ref);
    return !repeat;
  };

  const remember = (draft: ImportDraft, term: string, article: Article | null, meanings: string[]) => {
    const entry: KnownEntry = { ref: rowRef(draft.id), term, article, meanings: [...meanings] };
    batch.set(entry.ref, entry);
    addKnown(index, entry);
  };
  const absorb = (ref: string, meanings: readonly string[]) => {
    const entry = batch.get(ref);
    if (entry) absorbInto(entry, meanings);
  };

  return drafts.map((draft) => {
    const term = normalizeText(draft.term);
    // A cell larger than any record is reported as it is, not taken apart first.
    const meanings = draft.meaning.length > RECORD_BYTES_MAX ? [] : splitMeanings(draft.meaning, language);
    const article = parseArticle(draft.article, ALL_ARTICLES) ?? null;
    const base = { draft, term, article, meanings };
    // An earlier import already answered this row, and the word may have been corrected since. It stays as it is now.
    const link = draft.linked && !draft.excluded ? byRef.get(draft.linked) : undefined;
    if (link) return { draft, term: link.term, article: link.article, meanings: [], status: { kind: 'existing', entry: link, newMeanings: [], inBatch: !firstUse(link.ref) } };
    const errors = validateFields(draft.term, draft.article, draft.meaning, draft.plural, language);
    if (draft.excluded) return { ...base, status: { kind: 'excluded', invalid: errors.length > 0 } };
    if (errors.length) return { ...base, status: { kind: 'invalid', errors } };

    const found = classifyEntry(term, article, meanings, index);
    if (found.kind === 'new') {
      remember(draft, term, article, meanings);
      return { ...base, status: { kind: 'new' } };
    }
    if (found.kind === 'existing') {
      absorb(found.entry.ref, meanings);
      return { ...base, status: { ...found, inBatch: !firstUse(found.entry.ref) } };
    }
    const valid = draft.choice === SEPARATE || found.candidates.some((entry) => entry.ref === draft.choice);
    const choice = valid ? draft.choice : null;
    if (choice === SEPARATE) remember(draft, term, article, meanings);
    else if (choice) absorb(choice, meanings);
    const inBatch = choice !== null && choice !== SEPARATE && !firstUse(choice);
    return { ...base, status: { ...found, choice, inBatch } };
  });
}

/** Rows that stop an import until someone fixes or excludes them. */
export const needsAttention = (status: RowStatus): boolean => status.kind === 'invalid' || (status.kind === 'ambiguous' && status.choice === null);

export function blankDraft(id: string, rowIndex: number, fields: Partial<ImportDraft>): ImportDraft {
  // Broken text is marked at once: the review stops at the mark, and what the source said can still be stored.
  const [term, article, meaning, plural] = [fields.term, fields.article, fields.meaning, fields.plural].map((text) => repairText(text ?? '')) as [string, string, string, string];
  return { id, page: 0, rowIndex, flags: [], excluded: false, choice: null, edited: false, dismissed: [], extracted: { term: normalizeText(term), article: normalizeText(article), meaning: normalizeText(meaning) }, linked: null, ...fields, term, article, meaning, plural };
}

/** Whether what the source said can be kept with a corrected row. A longer cell is not, so that row is asked about again next time. */
export const keepsExtracted = ({ extracted }: Pick<ImportDraft, 'extracted'>): boolean => [extracted.term, extracted.article, extracted.meaning].every((text) => textLength(text) <= STORED_TEXT_MAX);

/** What a row adds up to. Every row has exactly one outcome, so the counts always add up to the rows. */
type RowOutcome = 'create' | 'existing' | 'repeat' | 'excluded' | 'invalid' | 'pending';

export function rowOutcome({ status }: Pick<ReviewedRow, 'status'>): RowOutcome {
  switch (status.kind) {
    case 'new':
      return 'create';
    case 'existing':
      return status.inBatch ? 'repeat' : 'existing';
    case 'ambiguous':
      if (status.choice === null) return 'pending';
      if (status.choice === SEPARATE) return 'create';
      return status.inBatch ? 'repeat' : 'existing';
    case 'excluded':
      return status.invalid ? 'invalid' : 'excluded';
    case 'invalid':
      return 'pending';
  }
}

type ImportTally = Record<RowOutcome, number>;

export function tallyRows(rows: readonly Pick<ReviewedRow, 'status'>[]): ImportTally {
  const tally: ImportTally = { create: 0, existing: 0, repeat: 0, excluded: 0, invalid: 0, pending: 0 };
  for (const row of rows) tally[rowOutcome(row)]++;
  return tally;
}

/** Automatic repairs that worked. They are history, shown with a row's details, and never ask for anything. */
const CORRECTION_FLAGS = ['wrapped', 'dehyphenated'] as const;
type CorrectionFlag = (typeof CORRECTION_FLAGS)[number];

/** Reasons to look at a row. Saving is still allowed; a warning means check, not wrong. */
const ARTICLE_FLAGS = ['article_missing', 'article_lowercase', 'wrapped_word'] as const;
/** What a file left open about a row. It holds until someone edits the row or accepts it. */
const SOURCE_FLAGS = ['columns_unclear', 'split_row', 'merged_cells', 'check_text'] as const;
export const WARNING_FLAGS = [...ARTICLE_FLAGS, ...SOURCE_FLAGS] as const;
type WarningFlag = (typeof WARNING_FLAGS)[number];

/** Each warning holds for as long as the text it is about: fixing the text is what clears it. */
const STILL_APPLIES: Readonly<Record<WarningFlag, (draft: ImportDraft) => boolean>> = {
  article_missing: (draft) => normalizeText(draft.article) === '',
  article_lowercase: (draft) => normalizeText(draft.article) !== '' && /^\p{Ll}/u.test(normalizeText(draft.term)),
  wrapped_word: (draft) => /\s\p{Ll}/u.test(normalizeText(draft.term)),
  columns_unclear: (draft) => !draft.edited,
  split_row: (draft) => !draft.edited,
  merged_cells: (draft) => !draft.edited,
  check_text: (draft) => !draft.edited,
};

export function rowWarnings(draft: ImportDraft): WarningFlag[] {
  if (draft.excluded) return [];
  return WARNING_FLAGS.filter((flag) => draft.flags.includes(flag) && !draft.dismissed.includes(flag) && STILL_APPLIES[flag](draft));
}

export const rowCorrections = (draft: ImportDraft): CorrectionFlag[] => CORRECTION_FLAGS.filter((flag) => draft.flags.includes(flag));

const withoutArticleWarnings = (draft: ImportDraft) => draft.flags.filter((flag) => !(ARTICLE_FLAGS as readonly string[]).includes(flag));

/**
 * Rows on their way into a learning language. The parsers know tables with an article column, and warn about articles
 * and German capitals. Another language has none of that, so a row keeps its
 * text whole, with any article put back where it stood, and those warnings go. A plural is a German noun's field,
 * which another language's words neither show nor edit, so it is not kept. Nothing else is dropped: what the source
 * said stays recorded, and the review shows every row before anything is saved.
 */
export function draftsFor(language: LearningLanguage, drafts: readonly ImportDraft[]): ImportDraft[] {
  if (hasArticles(language)) return [...drafts];
  const { clean } = rulesOf(language);
  return drafts.map((draft) => {
    const article = normalizeText(draft.article);
    const term = article ? normalizeText(`${article} ${draft.term}`) : draft.term;
    // Copied right-to-left text often carries invisible marks, which would make two words of one that looks the same.
    return { ...draft, term: clean(term), meaning: clean(draft.meaning), article: '', plural: '', flags: withoutArticleWarnings(draft) };
  });
}

const sameDecisions = (a: ImportDraft, b: ImportDraft) => a.term === b.term && a.article === b.article && a.meaning === b.meaning && a.plural === b.plural && a.excluded === b.excluded && a.choice === b.choice && a.dismissed.length === b.dismissed.length;

/** How many rows differ from what the source gave. Changing a row and changing it back counts as nothing. */
export function countEditedRows(original: readonly ImportDraft[], current: readonly ImportDraft[]): number {
  const before = new Map(original.map((draft) => [draft.id, draft]));
  let edited = 0;
  for (const draft of current) {
    const first = before.get(draft.id);
    if (first !== draft && (!first || !sameDecisions(first, draft))) edited++;
  }
  return edited;
}
