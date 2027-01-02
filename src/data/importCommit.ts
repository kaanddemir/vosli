import Dexie from 'dexie';
import { newId } from '../core/id';
import { keepsExtracted, needsAttention, reviewRows, rowOutcome, rowRef, SEPARATE, type ImportDraft, type ReviewedRow } from '../core/importReview';
import { withoutPlaceholder } from '../core/identity';
import { isStorableText } from '../core/limits';
import type { WordDraft } from '../core/vocabulary';
import type { AppDatabase } from './db';
import { assertSameLanguage, cleanCollectionName, createCustomCollection, sameName } from './collections';
import type { Collection, ImportRow, LearningLanguage, Source, Word } from './types';
import { addDismissals } from './dismissals';
import { noteUnsaved } from './unsaved';
import { isDismissalKey } from '../core/issues';
import { wordsOf, fitting, insertWord, knownEntryOf, LanguageMismatchError, withMeanings } from './words';

/** Raised when the review needs an answer, such as after the library changed in another tab. Nothing was written. */
export class ImportNotReadyError extends Error {
  override readonly name = 'ImportNotReadyError';
}

export interface ImportSource {
  /** The workspace the rows are imported into, chosen before the import began. It is never read from the file. */
  language: LearningLanguage;
  /** Empty for pasted text. */
  fileName: string;
  fileHash: string;
}

export type ImportTarget = { kind: 'none' } | { kind: 'collection'; id: string } | { kind: 'new_collection'; name: string };

/** The collections a document's words belong to. Paste and CSV imports have none. */
export interface SourceCollections {
  /** Used the first time this source is imported; afterwards its collection is reused. */
  pdfName: string;
}

export interface ImportSummary {
  /** Every row of the import. It equals created + existing + repeats + excluded + invalid. */
  rows: number;
  /** New words. */
  created: number;
  /** Rows matching a word that was already saved before this import. */
  existing: number;
  /** Rows repeating a word met earlier in this import. */
  repeats: number;
  excluded: number;
  /** Excluded rows that could not have been saved as they were. */
  invalid: number;
  /** How many already saved words gained a new source or collection. Part of existing, not added to it. */
  linked: number;
  meaningsAdded: number;
  collection: Collection | null;
  pdfCollection: Collection | null;
  /** This exact content was imported before. */
  sourceReused: boolean;
}

/** The answer a reviewed row resolves to: make a word, or use the word behind this ref. */
function plan(row: ReviewedRow): { create: true } | { create: false; ref: string } | null {
  const { status } = row;
  if (status.kind === 'new') return { create: true };
  if (status.kind === 'existing') return { create: false, ref: status.entry.ref };
  if (status.kind === 'ambiguous') return status.choice === SEPARATE ? { create: true } : { create: false, ref: status.choice! };
  return null;
}

/** The rows of one source that became words, in the order they were read. */
export const rowsOfSource = (db: AppDatabase, sourceId: string) => db.importRows.where('[sourceId+page+rowIndex+wordId]').between([sourceId, Dexie.minKey], [sourceId, Dexie.maxKey]);

const rowKey = (row: Pick<ImportRow, 'page' | 'rowIndex'>) => `${row.page}:${row.rowIndex}`;

async function addPdfCollection(db: AppDatabase, name: string, source: Source, now: number): Promise<Collection> {
  const last = await db.collections.orderBy('position').last();
  const collection: Collection = { id: newId(), language: source.language, kind: 'pdf', name, position: (last?.position ?? -1) + 1, sourceId: source.id, createdAt: now };
  await db.collections.add(collection);
  return collection;
}

/** One collection per source. A name already in use gets a number, so a changed file never looks like the original. */
async function pdfCollectionFor(db: AppDatabase, source: Source, name: string, now: number): Promise<Collection> {
  const own = await db.collections.where('kind').equals('pdf').filter((collection) => collection.sourceId === source.id).first();
  if (own) return own;
  const clean = cleanCollectionName(name);
  const others = await db.collections.where('kind').equals('pdf').filter((collection) => collection.language === source.language).toArray();
  let unique = clean;
  for (let n = 2; others.some((collection) => sameName(collection.name, unique)); n++) unique = `${clean} (${n})`;
  return addPdfCollection(db, unique, source, now);
}

/**
 * Writes a reviewed import in one transaction: any failure leaves every table as it was. The rows
 * are judged again against the words stored right now, so a stale review cannot create duplicates.
 * Import rows are the permanent record of where a word came from; custom lists never touch them.
 */
export async function commitImport(db: AppDatabase, input: { source: ImportSource; drafts: readonly ImportDraft[]; target: ImportTarget; collections?: SourceCollections | undefined }, now: number): Promise<ImportSummary> {
  return db.transaction('rw', [db.words, db.cards, db.reviewLogs, db.collections, db.collectionMembers, db.sources, db.importRows, db.meta], async () => {
    const { language } = input.source;
    // Only words of the import's own language: the same spelling in another language is another word.
    const saved = await wordsOf(db, language);
    const reviewed = reviewRows(input.drafts, saved.map(knownEntryOf), language);
    if (reviewed.some((row) => needsAttention(row.status))) throw new ImportNotReadyError();

    // A file imported into another language before is a different source here, so its rows link nothing of this one.
    let source: Source | undefined = await db.sources.where('[language+fileHash]').equals([language, input.source.fileHash]).first();
    const isRepeat = source !== undefined;
    // Whether this import leaves anything a backup would hold. The same file again may change nothing.
    let changed = !isRepeat;
    if (!source) {
      if (!isStorableText(input.source.fileName)) throw new Error('The file name is too long to store');
      source = { id: newId(), language, fileName: input.source.fileName, fileHash: input.source.fileHash, importedAt: now };
      await db.sources.add(source);
    }
    const sourceId = source.id;

    // What this source already recorded, so importing it again adds no row and no link twice.
    const prior = isRepeat ? await rowsOfSource(db, sourceId).toArray() : [];
    const wordsOfSource = new Set(prior.map((row) => row.wordId));

    let collection: Collection | null = null;
    if (input.target.kind === 'new_collection') collection = await createCustomCollection(db, input.target.name, now, language);
    if (input.target.kind === 'collection') {
      collection = (await db.collections.get(input.target.id)) ?? null;
      if (collection?.kind !== 'custom') throw new ImportNotReadyError();
      if (collection.language !== language) throw new LanguageMismatchError(`Collection ${collection.id} is not ${language}`);
    }

    const collections = input.collections;
    const savesWords = reviewed.some((row) => plan(row) !== null);
    const pdfCollection = collections && savesWords ? await pdfCollectionFor(db, source, collections.pdfName, now) : null;

    const words = new Map(saved.map((word) => [word.id, word]));
    const made = new Map<string, Word>();
    const linked = new Set<string>();
    const summary: ImportSummary = { rows: reviewed.length, created: 0, existing: 0, repeats: 0, excluded: 0, invalid: 0, linked: 0, meaningsAdded: 0, collection, pdfCollection, sourceReused: isRepeat };

    const join = async (target: Collection, wordId: string): Promise<boolean> => {
      assertSameLanguage(target, words.get(wordId)!);
      if (await db.collectionMembers.get([target.id, wordId])) return false;
      await db.collectionMembers.add({ collectionId: target.id, wordId, addedAt: now });
      return true;
    };

    for (const row of reviewed) {
      const action = plan(row);
      const outcome = rowOutcome(row);

      if (!action) {
        if (outcome === 'invalid') summary.invalid++;
        else summary.excluded++;
        continue;
      }

      let word: Word;
      if (action.create) {
        const draft: WordDraft = { term: row.term, article: row.article, meanings: row.meanings, plural: withoutPlaceholder(row.draft.plural) || null };
        word = await insertWord(db, draft, now, language);
        words.set(word.id, word);
        made.set(rowRef(row.draft.id), word);
        summary.created++;
      } else {
        const existing = made.get(action.ref) ?? words.get(action.ref);
        if (!existing) throw new ImportNotReadyError();
        if (existing.language !== language) throw new LanguageMismatchError(`Word ${existing.id} is not ${language}`);
        const merged = withMeanings(existing, row.meanings, now);
        const plural = row.draft.linked ? '' : withoutPlaceholder(row.draft.plural);
        const updated = plural && !merged.plural ? fitting({ ...merged, plural, updatedAt: now }) : merged;
        if (updated !== existing) {
          await db.words.put(updated);
          changed = true;
        }
        summary.meaningsAdded += updated.meanings.length - existing.meanings.length;
        word = updated;
        words.set(word.id, word);
        if (action.ref.startsWith('row:')) made.set(action.ref, word);
        if (outcome === 'repeat') summary.repeats++;
        else summary.existing++;
      }

      // One record per row of the source, so a word listed on two pages keeps both places.
      const { page, rowIndex, edited, extracted } = row.draft;
      if (!(await db.importRows.get([sourceId, page, rowIndex, word.id]))) {
        await db.importRows.add({ sourceId, page, rowIndex, wordId: word.id, ...(edited && keepsExtracted(row.draft) ? { extracted } : {}) });
        changed = true;
      }
      const newToSource = !wordsOfSource.has(word.id);
      wordsOfSource.add(word.id);

      let joined = false;
      if (collection && (await join(collection, word.id))) joined = true;
      if (pdfCollection && (await join(pdfCollection, word.id))) joined = true;
      if (!made.has(rowRef(row.draft.id)) && outcome === 'existing' && (newToSource || joined)) linked.add(word.id);
    }
    await addDismissals(db, reviewed.filter((row) => !row.draft.excluded).flatMap((row) => row.draft.dismissed.filter(isDismissalKey)), now);
    if (changed) await noteUnsaved(db, now);
    summary.linked = linked.size;
    return summary;
  });
}

/**
 * Importing a file again: rows a person corrected in the review, and which still say what they said
 * then, point at the word they became, so that answer is not asked for or undone. Other rows are judged
 * as usual, which asks about any word changed later in the dictionary.
 */
export async function linkEarlierRows(db: AppDatabase, sourceId: string, drafts: readonly ImportDraft[]): Promise<ImportDraft[]> {
  const earlier = await rowsOfSource(db, sourceId).toArray();
  const byPlace = new Map<string, ImportRow[]>();
  for (const row of earlier) byPlace.set(rowKey(row), [...(byPlace.get(rowKey(row)) ?? []), row]);
  return drafts.map((draft) => {
    const match = byPlace.get(rowKey(draft))?.find(({ extracted }) => extracted && extracted.term === draft.extracted.term && extracted.article === draft.extracted.article && extracted.meaning === draft.extracted.meaning);
    return match ? { ...draft, linked: match.wordId } : draft;
  });
}
