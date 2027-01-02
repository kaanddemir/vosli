import { articleAfter, parseArticle } from './articles';
import { isSupplement, readHeader, type HeaderRole } from './headers';
import { normalizeText, withoutPlaceholder } from './identity';
import { withoutListMarks } from './listMarks';
import { rulesOf } from './languages';
import { ALL_ARTICLES, articlesOf, hasArticles, type LearningLanguage } from './languages/capabilities';

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** Whether pasted text is more than a file may be, measured as a file of it would be. */
export const isTooMuchText = (text: string): boolean => text.length > MAX_IMPORT_BYTES || (text.length * 3 > MAX_IMPORT_BYTES && new TextEncoder().encode(text).length > MAX_IMPORT_BYTES);

/** UTF-8 first. Excel often saves Windows-1254 or UTF-16, which would otherwise turn ş and ß into junk. */
export function decodeBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1254').decode(bytes);
  }
}

/**
 * Where a quoted field ends: at a quote with the delimiter or the end of the line after it. -1 when the first closing
 * quote stands inside text or there is none, so the opening one quotes nothing and must not swallow the lines below.
 */
function closingQuote(text: string, from: number, delimiter: string): { at: number; missing: boolean } {
  let at = from;
  for (;;) {
    at = text.indexOf('"', at);
    if (at < 0) return { at: -1, missing: true };
    if (text[at + 1] !== '"') break;
    at += 2;
  }
  let next = at + 1;
  while (text[next] === ' ') next++;
  const ends = next >= text.length || text[next] === delimiter || text[next] === '\n' || text[next] === '\r';
  return { at: ends ? at : -1, missing: false };
}

/** RFC 4180: quoted fields, doubled quotes, and line breaks inside quotes. Rows of only blanks are dropped. */
export function parseDelimited(input: string, delimiter: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let fieldStart = true;

  const endField = () => {
    row.push(field.trim());
    field = '';
    fieldStart = true;
  };
  const endRow = () => {
    endField();
    if (row.some((cell) => cell !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"' && fieldStart) {
      const close = closingQuote(text, i + 1, delimiter);
      if (close.at >= 0) {
        field += text.slice(i + 1, close.at).replace(/""/g, '"');
        i = close.at;
      } else if (!close.missing) {
        field += char;
      }
      fieldStart = false;
    } else if (char === delimiter) {
      endField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      field += char;
      if (char !== ' ') fieldStart = false;
    }
  }
  endRow();
  return rows;
}

const DELIMITERS = ['\t', ';', ',', '|'] as const;

/** The delimiter giving most lines the same column count. On a tie the earlier one wins: commas are common inside meanings. */
export function detectDelimiter(text: string): string | null {
  const sample = text.split(/\r?\n/).slice(0, 50).join('\n');
  let best: { delimiter: string; share: number } | null = null;
  for (const delimiter of DELIMITERS) {
    const counts = parseDelimited(sample, delimiter).map((row) => row.length);
    if (counts.length === 0) continue;
    const frequency = new Map<number, number>();
    for (const count of counts) if (count >= 2) frequency.set(count, (frequency.get(count) ?? 0) + 1);
    const share = Math.max(0, ...frequency.values()) / counts.length;
    if (share >= 0.8 && (!best || share > best.share)) best = { delimiter, share };
  }
  return best?.delimiter ?? null;
}

/** The delimiter of a first line that names its columns. It holds even where unquoted commas give many rows another length. */
function headerDelimiter(text: string, language: LearningLanguage): string | null {
  const line = text.trimStart().split(/\r\n|\r|\n/, 1)[0]!;
  return DELIMITERS.find((delimiter) => {
    const { roles } = readHeader(parseDelimited(line, delimiter)[0] ?? [], language);
    return roles.includes('term') && roles.includes('meaning');
  }) ?? null;
}

export type ColumnRole = HeaderRole | 'ignore';

export interface ColumnMapping {
  hasHeader: boolean;
  roles: ColumnRole[];
}

/** The entries in a table. Its header is not one of them. */
export const countEntries = (rows: readonly string[][], mapping: ColumnMapping): number => Math.max(0, rows.length - (mapping.hasHeader ? 1 : 0));

/** What a column can be. Articles and plurals come with a language that has them; another language's word is only its text. */
export const columnRolesFor = (language: LearningLanguage): readonly ColumnRole[] => (hasArticles(language) ? ['term', 'article', 'meaning', 'plural', 'ignore'] : ['term', 'meaning', 'ignore']);

const isArticleColumn = (rows: readonly string[][], column: number, language: LearningLanguage) => {
  const cells = rows.map((row) => row[column] ?? '');
  return cells.some((cell) => cell !== '') && cells.every((cell) => parseArticle(cell, articlesOf(language)) !== undefined);
};

/** The number of cells most rows have. A row with more has a delimiter inside its text. */
function usualWidth(rows: readonly string[][]): number {
  const counts = new Map<number, number>();
  for (const row of rows) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
}

/** A guess the review can correct. confident is false only when a person must choose the columns. */
export function guessColumns(rows: readonly string[][], language: LearningLanguage): { mapping: ColumnMapping; confident: boolean } {
  const first = rows[0] ?? [];
  const header = readHeader(first, language);
  const named = header.roles.includes('term') && header.roles.includes('meaning');
  const width = named ? Math.max(first.length, usualWidth(rows.slice(1))) : usualWidth(rows);
  const roles: ColumnRole[] = Array.from({ length: width }, () => 'ignore');
  const offered = columnRolesFor(language);

  header.roles.forEach((role, column) => {
    if (role && column < width && offered.includes(role) && !roles.includes(role)) roles[column] = role;
  });
  if (named) {
    // A column is only left out without asking when its header says what it is, or it is empty.
    const explained = (column: number) => header.roles[column] || isSupplement(first[column] ?? '') || rows.slice(1).every((row) => !row[column]);
    return { mapping: { hasHeader: true, roles }, confident: !header.unclear && roles.every((role, column) => role !== 'ignore' || explained(column)) };
  }

  roles.fill('ignore');
  const articleColumn = width >= 3 && offered.includes('article') ? roles.findIndex((_, column) => isArticleColumn(rows, column, language)) : -1;
  if (articleColumn >= 0) roles[articleColumn] = 'article';
  const rest = roles.flatMap((role, column) => (role === 'ignore' ? [column] : []));
  if (rest[0] !== undefined) roles[rest[0]] = 'term';
  if (rest[1] !== undefined) roles[rest[1]] = 'meaning';
  return { mapping: { hasHeader: false, roles }, confident: rest.length === 2 };
}

export const mappingIsComplete = (mapping: ColumnMapping): boolean => mapping.roles.includes('term') && mapping.roles.includes('meaning');

/** Assigns a role to a column. A role lives in one column, so the column that had it is released. */
export function assignRole(mapping: ColumnMapping, column: number, role: ColumnRole): ColumnMapping {
  const roles = mapping.roles.map((current, index) => (index === column ? role : current === role ? 'ignore' : current));
  return { ...mapping, roles };
}

export interface ParsedRow {
  rowIndex: number;
  term: string;
  article: string;
  meaning: string;
  plural: string;
  flags?: string[];
}

/**
 * A row with more cells than the table has columns was cut at a delimiter inside its text. Which cell that was cannot
 * be told, so everything from the meaning on is kept there and the row is marked.
 */
function withSpill(row: readonly string[], { roles }: ColumnMapping): { meaning: string; spilled: boolean } {
  const at = roles.indexOf('meaning');
  const meaning = at >= 0 ? (row[at] ?? '') : '';
  const spill = row.slice(roles.length).filter(Boolean);
  if (spill.length === 0) return { meaning, spilled: false };
  const unused = row.slice(0, roles.length).filter((cell, column) => column > at && roles[column] === 'ignore' && cell);
  return { meaning: [meaning, ...unused, ...spill].filter(Boolean).join(', '), spilled: true };
}

/** An article column wins; otherwise der Apfel in the word column is split. An article it cannot read stays visible for correction. */
export function rowsFromTable(rows: readonly string[][], mapping: ColumnMapping, language: LearningLanguage): ParsedRow[] {
  const column = (role: ColumnRole) => mapping.roles.indexOf(role);
  const [term, article, plural] = [column('term'), column('article'), column('plural')];
  const cell = (row: readonly string[], index: number) => (index >= 0 ? (row[index] ?? '') : '');
  const body = rows.slice(mapping.hasHeader ? 1 : 0);
  const terms = withoutListMarks(body.map((row) => cell(row, term)));
  return body.map((row, index) => {
    const { meaning, spilled } = withSpill(row, mapping);
    const typed = cell(row, article);
    const split = rulesOf(language).splitTerm(terms[index]!);
    return {
      rowIndex: index + (mapping.hasHeader ? 1 : 0),
      term: typed ? normalizeText(terms[index]!) : split.term,
      article: typed || (split.article ?? ''),
      meaning: withoutPlaceholder(meaning),
      plural: withoutPlaceholder(cell(row, plural)),
      ...(spilled ? { flags: ['merged_cells'] } : {}),
    };
  });
}

export function splitLine(line: string, language: LearningLanguage): { term: string; meaning: string } {
  const value = normalizeText(line.replace(/\t/g, '\u0001')).replace(/\u0001/g, '\t');
  const { lineSeparators, splitTerm } = rulesOf(language);
  // Apfel, der, elma: the comma belongs to the article form before it separates the meaning.
  const [, suffixed = '', rest = ''] = /^([^,]+,\s*[^\s,]+)\s*,\s*(.+)$/u.exec(value) ?? [];
  if (articleAfter(suffixed, ALL_ARTICLES) && splitTerm(suffixed).article) return { term: suffixed, meaning: rest };
  for (const separator of lineSeparators) {
    const match = separator.exec(value);
    if (match && match.index > 0) return { term: value.slice(0, match.index).trim(), meaning: value.slice(match.index + match[0].length).trim() };
  }
  return { term: value, meaning: '' };
}

/** One entry per line. A line without a meaning stays, so it can be completed in the review. */
export function rowsFromLines(text: string, language: LearningLanguage): ParsedRow[] {
  const rows: ParsedRow[] = [];
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  withoutListMarks(lines.map((line) => line.trimStart()))
    .forEach((line, rowIndex) => {
      if (!line.trim()) return;
      const { term, meaning } = splitLine(line, language);
      const split = rulesOf(language).splitTerm(term);
      rows.push({ rowIndex, term: split.term, article: split.article ?? '', meaning, plural: '' });
    });
  return rows;
}

type ParsedInput = { kind: 'lines'; rows: ParsedRow[] } | { kind: 'table'; table: string[][]; mapping: ColumnMapping; confident: boolean };

/**
 * Pasted text is lines unless it is plainly a table of three or more columns, because a comma in a
 * pasted line usually separates meanings. A file is a table whenever one delimiter fits.
 */
export function parseImportText(input: string, origin: 'paste' | 'file', language: LearningLanguage): ParsedInput {
  // Excel names the delimiter in a first line of its own, which is no row.
  const [declaration = '', named = ''] = /^﻿?"?sep=(.)"?[ \t]*(?:\r\n|\r|\n)/iu.exec(input) ?? [];
  const text = input.slice(declaration.length);
  const delimiter = named || headerDelimiter(text, language) || detectDelimiter(text);
  if (delimiter && (named || origin === 'file' || delimiter === '\t' || (delimiter !== ',' && parseDelimited(text, delimiter)[0]!.length >= 3))) {
    const table = parseDelimited(text, delimiter);
    return { kind: 'table', table, ...guessColumns(table, language) };
  }
  return { kind: 'lines', rows: rowsFromLines(text, language) };
}
