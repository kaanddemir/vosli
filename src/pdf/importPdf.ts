import { hashBytes, newId } from '../core/id';
import { parseVocabularyPages, type PdfParseResult } from '../core/pdf/layout';
import { blankDraft, draftsFor, reviewRows, tallyRows, type ImportDraft } from '../core/importReview';
import { COLLECTION_NAME_MAX, startOf } from '../core/limits';
import { MAX_IMPORT_ROWS } from '../core/tabular';
import type { AppDatabase } from '../data/db';
import { linkEarlierRows, rowsOfSource, type ImportSource, type SourceCollections } from '../data/importCommit';
import { listWords } from '../data/repository';
import type { LearningLanguage } from '../core/languages/capabilities';
import { knownEntryOf } from '../data/words';
import { PdfCancelled, PdfReadError, readPdfText, MAX_PDF_BYTES, type PdfLibrary } from './readPdf';

export type PdfNotice = { kind: 'no_table' | 'no_text' | 'guessed' | 'plain' | 'ignored'; pages: number[] } | { kind: 'repaired'; count: number } | { kind: 'skipped'; names: string[] };

/** What the review shows about a PDF, next to its rows. */
export interface PdfReviewInfo {
  pageCount: number;
  notices: PdfNotice[];
  /** Exactly this content was imported before. Its source record is what recognizes it, whatever is left of its words. */
  reused: boolean;
  /** How much of what that import saved is still in the dictionary. Deleted words leave no trace, so they read as new. */
  remaining: 'none' | 'some' | 'all';
  /** Rows the import would save as new words. Their learning history, if they had any, is not coming back. */
  missingWords: number;
  /** No collection of this file exists, so saving creates one and it needs a name. */
  namesCollection: boolean;
  /** Another PDF with this name, but different content, was imported before. */
  sameNameDifferent: boolean;
}

export interface PdfImport {
  source: ImportSource;
  drafts: ImportDraft[];
  info: PdfReviewInfo;
  collections: SourceCollections;
}

/** The URL-style name that course downloads have: Konu+sonu+kelime+listesi.pdf reads as words. */
export function collectionNameOf(fileName: string): string {
  const stem = fileName.replace(/\.pdf$/iu, '').replace(/\+/g, ' ').replace(/\s+/g, ' ').trim();
  return startOf(stem || fileName, COLLECTION_NAME_MAX);
}

function noticesOf(parsed: PdfParseResult): PdfNotice[] {
  const pagesWith = (test: (page: PdfParseResult['pages'][number]) => boolean) => parsed.pages.filter(test).map((page) => page.page);
  const notices: PdfNotice[] = [];
  const add = (kind: 'no_table' | 'no_text' | 'guessed' | 'plain' | 'ignored', pages: number[]) => {
    if (pages.length) notices.push({ kind, pages });
  };
  add('no_table', pagesWith((page) => page.mode === 'no_table'));
  add('no_text', pagesWith((page) => page.mode === 'no_text'));
  add('guessed', pagesWith((page) => page.mode === 'inferred' || page.mode === 'inherited'));
  add('plain', pagesWith((page) => page.mode === 'lines'));
  add('ignored', pagesWith((page) => page.rows > 0 && page.mode !== 'inferred' && page.ignoredLines > 0));
  const names = [...new Set(parsed.pages.flatMap((page) => page.skipped))];
  if (names.length) notices.push({ kind: 'skipped', names });
  const repaired = parsed.repairs.reduce((sum, repair) => sum + repair.count, 0);
  if (repaired) notices.push({ kind: 'repaired', count: repaired });
  return notices;
}

interface PdfImportOptions {
  signal?: AbortSignal | undefined;
  onProgress?: ((done: number, total: number) => void) | undefined;
}

/**
 * PDF → text → rows → drafts ready for the review. It only reads the database, to recognize a file
 * seen before; everything is written later by the commit, after a person has confirmed.
 */
export async function preparePdfImport(db: AppDatabase, language: LearningLanguage, lib: PdfLibrary, fileName: string, bytes: Uint8Array<ArrayBuffer>, options: PdfImportOptions = {}): Promise<PdfImport> {
  if (bytes.length > MAX_PDF_BYTES) throw new PdfReadError('too_large');
  // First: PDF.js takes the buffer away to its worker.
  const fileHash = await hashBytes(bytes);
  if (options.signal?.aborted) throw new PdfCancelled();

  const parsed = parseVocabularyPages(await readPdfText(lib, bytes, options), language);
  if (parsed.pages.every((page) => page.mode === 'no_text')) throw new PdfReadError('no_text');
  if (parsed.rows.length === 0) throw new PdfReadError('no_table');
  if (parsed.rows.length > MAX_IMPORT_ROWS) throw new PdfReadError('too_many_rows');

  // Only this language's sources: the same file imported into another language is not the one seen before here.
  const known = await db.sources.where('[language+fileHash]').equals([language, fileHash]).first();
  const sameName = known ? 0 : await db.sources.filter((source) => source.language === language && source.fileName === fileName).count();

  const drafts = draftsFor(language, parsed.rows.map((row) => blankDraft(newId(), row.rowIndex, { page: row.page, term: row.term, article: row.article, meaning: row.meaning, plural: row.plural, flags: row.flags })));

  const prepared = known ? await linkEarlierRows(db, known.id, drafts) : drafts;
  const stillLinked = known ? await rowsOfSource(db, known.id).count() : 0;
  const ownCollection = known ? await db.collections.where('kind').equals('pdf').filter((collection) => collection.sourceId === known.id).count() : 0;
  const missingWords = known ? tallyRows(reviewRows(prepared, (await listWords(db, language)).map(knownEntryOf), language)).create : 0;

  return {
    source: { language, fileName, fileHash },
    drafts: prepared,
    info: {
      pageCount: parsed.pages.length,
      notices: noticesOf(parsed),
      reused: known !== undefined,
      remaining: stillLinked === 0 ? 'none' : missingWords > 0 ? 'some' : 'all',
      missingWords,
      namesCollection: ownCollection === 0,
      sameNameDifferent: sameName > 0,
    },
    collections: { pdfName: collectionNameOf(fileName) },
  };
}
