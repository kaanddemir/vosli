import { parseArticle } from '../articles';
import { readHeader, type HeaderRole } from '../headers';
import { normalizeText, withoutPlaceholder } from '../identity';
import { rulesOf } from '../languages';
import { ALL_ARTICLES, type LearningLanguage } from '../languages/capabilities';
import { withoutListMarks } from '../listMarks';
import { hasUnreadableText } from '../vocabulary';
import { joinCell, withoutInvisible, type CellText, type PdfTextItem } from './text';

export type { PdfTextItem } from './text';

export interface PdfPageText {
  page: number;
  items: PdfTextItem[];
}

export interface PdfRow {
  page: number;
  /** Position among the rows of its page, from 1. */
  rowIndex: number;
  term: string;
  article: string;
  meaning: string;
  plural: string;
  flags: string[];
}

/** How a page was read. "inferred" and "lines" were not confirmed by a printed table header. */
type PageMode = 'header' | 'inherited' | 'inferred' | 'lines' | 'no_table' | 'no_text';

interface PdfPageReport {
  page: number;
  mode: PageMode;
  rows: number;
  /** Lines around a table that were left out, such as page numbers. */
  ignoredLines: number;
  /** Headers of columns that hold neither words nor meanings, such as examples. Their text was left out. */
  skipped: string[];
}

interface GlyphRepair {
  font: string;
  code: number;
  count: number;
}

export interface PdfParseResult {
  rows: PdfRow[];
  pages: PdfPageReport[];
  repairs: GlyphRepair[];
}

const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/u;
const LETTER = /\p{L}/gu;

/**
 * The course PDFs draw the letter i with a Turkish glyph that has no Unicode value, so PDF.js
 * reports it as one control character, a different one per file. It is only repaired when a font
 * has exactly one such character, never a real i but a Turkish ı, and uses it as often as a
 * language uses i. Anything else stays as it is and the review refuses it, because guessing would
 * change words.
 */
export function repairGlyphs(pages: readonly PdfPageText[]): { pages: PdfPageText[]; repairs: GlyphRepair[] } {
  const fonts = new Map<string, { controls: Map<string, number>; realI: number; dotless: number; letters: number }>();
  for (const { items } of pages) {
    for (const { text, font } of items) {
      let entry = fonts.get(font);
      if (!entry) fonts.set(font, (entry = { controls: new Map(), realI: 0, dotless: 0, letters: 0 }));
      for (const char of text) {
        if (CONTROL.test(char)) entry.controls.set(char, (entry.controls.get(char) ?? 0) + 1);
        if (char === 'i') entry.realI++;
        if (char === 'ı') entry.dotless++;
      }
      entry.letters += text.match(LETTER)?.length ?? 0;
    }
  }

  const fixes = new Map<string, string>();
  const repairs: GlyphRepair[] = [];
  for (const [font, entry] of fonts) {
    if (entry.controls.size !== 1 || entry.realI > 0 || entry.dotless === 0) continue;
    const [char, count] = [...entry.controls][0]!;
    if (count / (entry.letters + count) < 0.02) continue;
    fixes.set(font, char);
    repairs.push({ font, code: char.codePointAt(0)!, count });
  }

  const clean = (item: PdfTextItem) => {
    const broken = fixes.get(item.font);
    const text = broken ? item.text.split(broken).join('i') : item.text;
    return { ...item, text: withoutInvisible(text) };
  };
  return { pages: pages.map((page) => ({ page: page.page, items: page.items.map(clean) })), repairs };
}

type ColumnKind = HeaderRole | 'ignore';

interface Column {
  kind: ColumnKind;
  center: number;
  /** What a column that is left out was called. */
  name?: string;
}

const median = (values: readonly number[], fallback: number) => {
  if (values.length === 0) return fallback;
  return [...values].sort((a, b) => a - b)[values.length >> 1]!;
};

interface Line {
  y: number;
  items: PdfTextItem[];
}

const centerOf = (item: PdfTextItem) => item.x + item.width / 2;

/** Stream order means nothing in these files, so lines come from positions alone. */
function linesOf(items: readonly PdfTextItem[], height: number): Line[] {
  const lines: Line[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y)) {
    const last = lines.at(-1);
    if (last && Math.abs(last.y - item.y) <= height * 0.5) last.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines;
}

interface HeaderCell {
  text: string;
  center: number;
}

/** The cells of a header line. Words of one header stand no further apart than a space. */
function headerCells(line: Line): HeaderCell[] {
  const cells: PdfTextItem[][] = [];
  let end = -Infinity;
  for (const item of [...line.items].sort((a, b) => a.x - b.x)) {
    if (item.x - end < item.height * 0.4) cells.at(-1)!.push(item);
    else cells.push([item]);
    end = Math.max(end, item.x + item.width);
  }
  return cells.map(joinCell).map(({ text, left, right }) => ({ text, center: (left + right) / 2 }));
}

/**
 * The columns of each table on a header line. Side-by-side tables repeat the same headers. A header that names neither
 * words nor meanings still marks a column, so what stands under it never runs into its neighbor.
 */
function tablesInHeader(line: Line, language: LearningLanguage): { tables: Column[][]; unclear: boolean } {
  const found = tablesOf(headerCells(line), language);
  // In a narrow table two headers can stand as close as two words of one.
  return found.tables.length ? found : tablesOf([...line.items].sort((a, b) => a.x - b.x).map((item) => ({ text: item.text, center: centerOf(item) })), language);
}

function tablesOf(cells: readonly HeaderCell[], language: LearningLanguage): { tables: Column[][]; unclear: boolean } {
  const tables: Column[][] = [];
  let current: Column[] = [];
  const { roles, unclear } = readHeader(cells.map((cell) => cell.text), language);
  for (const [index, { text, center }] of cells.entries()) {
    const kind = roles[index];
    if (kind && current.some((column) => column.kind === kind)) {
      tables.push(current);
      current = [];
    }
    current.push(kind ? { kind, center } : { kind: 'ignore', center, name: text });
  }
  tables.push(current);
  return { tables: tables.filter((table) => table.some((c) => c.kind === 'term') && table.some((c) => c.kind === 'meaning')), unclear };
}

const COUNTER = /^(\d{1,4})[.)]?$/u;

/** Drops a column of its own that only numbers the rows: it counts up by one, line after line, before at least two other cells. */
function withoutNumbering(lines: readonly Line[]): Line[] {
  const numbered = new Map<Line, PdfTextItem>();
  for (const line of lines) {
    const first = line.items.reduce((left, item) => (item.x < left.x ? item : left));
    if (line.items.length > 2 && COUNTER.test(first.text.trim())) numbered.set(line, first);
  }
  const rows = lines.filter((line) => line.items.length > 1).length;
  const numbers = [...numbered.values()].map((item) => Number(COUNTER.exec(item.text.trim())![1]));
  if (numbers.length < 3 || numbers.length < rows * 0.6 || numbers.some((number, index) => index > 0 && number !== numbers[index - 1]! + 1)) return [...lines];
  return lines.map((line) => ({ y: line.y, items: line.items.filter((item) => item !== numbered.get(line)) }));
}

/**
 * Where one column ends and the next begins: the widest empty stretch between their centers.
 * This suits centered and left-aligned tables alike. With no empty stretch, the middle.
 */
function boundaries(columns: readonly Column[], items: readonly PdfTextItem[]): number[] {
  const result: number[] = [];
  const spans = items.map((item) => [item.x, item.x + item.width] as const).sort((a, b) => a[0] - b[0]);
  for (let i = 0; i + 1 < columns.length; i++) {
    const left = columns[i]!.center;
    const right = columns[i + 1]!.center;
    let reach = left;
    let best = 0;
    let at = (left + right) / 2;
    for (const [start, end] of spans) {
      if (end <= left) continue;
      if (start >= right) break;
      if (start - reach > best) {
        best = start - reach;
        at = (start + reach) / 2;
      }
      reach = Math.max(reach, end);
    }
    if (right - reach > best) at = (right + reach) / 2;
    result.push(at);
  }
  return result;
}

const columnIndex = (limits: readonly number[], x: number) => {
  let index = 0;
  while (index < limits.length && x >= limits[index]!) index++;
  return index;
};

interface Cells {
  y: number;
  term: string;
  article: string;
  meaning: string;
  plural: string;
  flags: string[];
}

const addFlag = (row: Cells, flag: string) => {
  if (!row.flags.includes(flag)) row.flags.push(flag);
};

const DASH = /^[-–—]$/u;
const NOISE = /^(\d{1,4}|(sayfa|seite|page|página|pagina|strona|страница|стр\.)\s*\d+|\d+\s*\/\s*\d+|\S*(www\.|https?:|\.com|\.de|@)\S*)$/iu;
const FILLED: readonly HeaderRole[] = ['term', 'meaning', 'plural'];
const LINE_END_HYPHEN = /\p{L}-$/u;
const STARTS_LOWERCASE = /^\p{Ll}/u;
/** Vor- und Nachname: this hyphen belongs to the text. */
const KEEPS_HYPHEN = /^(und|oder|bzw\.?|ve|veya|ya da)\b/iu;

/** Page 3 or Seite 3 / 12, printed anywhere on the first or last line of a page. */
const PAGE_NUMBER = /^(sayfa|seite|page|página|pagina|strona|страница|стр\.)\s*\d+(\s*(\/|von|of|de|di|z|из)\s*\d+)?$/iu;
/** How many lines at the top and at the bottom of a page can be a header or footer. */
const EDGE_LINES = 3;

interface PageLines {
  page: number;
  height: number;
  lines: Line[];
}

/**
 * The headers and footers of a file: lines at the edge of a page that name the page, or that stand clear of the text
 * and come back at the same place on another page, the same or counting with the pages. The header of a table is not one.
 */
function runningLines(pages: readonly PageLines[], isTableHeader: (line: Line) => boolean): Set<Line> {
  const found = new Set<Line>();
  const seen = new Map<string, { page: number; line: Line; numbers: number[]; clear: boolean }[]>();
  // Measured over the whole file: a last page may hold little more than its footer.
  const size = median(pages.map(({ height }) => height), 10);
  const pitch = median(pages.flatMap(({ lines }) => lines.slice(1).map((line, index) => lines[index]!.y - line.y)), size * 1.6);
  for (const { page, lines } of pages) {
    lines.forEach((line, index) => {
      const fromEnd = lines.length - 1 - index;
      if ((index >= EDGE_LINES && fromEnd >= EDGE_LINES) || isTableHeader(line)) return;
      if ((index === 0 || fromEnd === 0) && headerCells(line).some((cell) => PAGE_NUMBER.test(cell.text))) found.add(line);
      const inward = index < fromEnd ? line.y - (lines[index + 1]?.y ?? -Infinity) : (lines[index - 1]?.y ?? Infinity) - line.y;
      const text = joinCell(line.items).text;
      const key = `${Math.round(line.y / size)} ${text.replace(/\d+/gu, '#')}`;
      seen.set(key, [...(seen.get(key) ?? []), { page, line, numbers: (text.match(/\d+/gu) ?? []).map(Number), clear: inward > pitch * 1.3 }]);
    });
  }
  for (const group of seen.values()) {
    const first = group[0]!;
    const repeats = group.length > 1 && group.every(({ page, numbers, clear }) => clear && numbers.every((number, index) => number === first.numbers[index] || number - first.numbers[index]! === page - first.page));
    if (repeats) for (const { line } of group) found.add(line);
  }
  return found;
}

/**
 * Continues a wrapped cell. Kranken- then haus is one word: the hyphen only marked the line end.
 * A word cut with no hyphen at all cannot be told from two words, so it is marked for a person.
 */
function continueCell(row: Cells, kind: HeaderRole, text: string): void {
  const before = row[kind];
  const mark = (flag: string) => addFlag(row, flag);
  mark('wrapped');
  if (before && LINE_END_HYPHEN.test(before) && STARTS_LOWERCASE.test(text) && !KEEPS_HYPHEN.test(text)) {
    row[kind] = before.slice(0, -1) + text;
    mark('dehyphenated');
    return;
  }
  if (before && kind === 'term' && STARTS_LOWERCASE.test(text)) mark('wrapped_word');
  row[kind] = before ? `${before} ${text}` : text;
}

interface ReadLine {
  cells: Cells;
  parts: Partial<Record<HeaderRole, CellText>>;
}

/** Runs of one cell stand further apart than this, in letter heights, only where a column has no header of its own. */
const WIDE_GAP = 2;
const COLUMN_GAP = 0.6;

/** The text of each column on each line. Lines with text only in columns that are left out hold nothing. */
function readCells(lines: readonly Line[], columns: readonly Column[], limits: readonly number[]): ReadLine[] {
  const read = lines.flatMap((line): ReadLine[] => {
    const items = new Map<ColumnKind, PdfTextItem[]>();
    for (const item of line.items) {
      const { kind } = columns[columnIndex(limits, centerOf(item))]!;
      items.set(kind, [...(items.get(kind) ?? []), item]);
    }
    items.delete('ignore');
    if (items.size === 0) return [];
    const parts = Object.fromEntries([...items].map(([kind, own]) => [kind, joinCell(own)])) as ReadLine['parts'];
    const text = (kind: HeaderRole) => parts[kind]?.text ?? '';
    return [{ parts, cells: { y: line.y, term: text('term'), article: text('article'), meaning: text('meaning'), plural: text('plural'), flags: Object.values(parts).some((part) => part.unsure) ? ['check_text'] : [] } }];
  });

  // Once several cells turn out to hold two columns, the ones where the columns stand close together do as well.
  for (const kind of ['term', 'meaning'] as const) {
    const wide = read.filter(({ parts }) => (parts[kind]?.gap ?? 0) > WIDE_GAP).length;
    const limit = wide > Math.max(1, read.length * 0.2) ? COLUMN_GAP : WIDE_GAP;
    for (const { cells, parts } of read) if ((parts[kind]?.gap ?? 0) > limit) addFlag(cells, 'merged_cells');
  }
  return read;
}

/** Whether a text continues the one above it: a cell only wraps when the next word had no room left on its line. */
function continues(above: CellText, below: CellText, widest: number, height: number): boolean {
  const word = below.text.split(' ')[0]!;
  const width = ((below.right - below.left) * word.length) / Math.max(1, below.text.length);
  const space = LINE_END_HYPHEN.test(above.text) ? 0 : height * 0.2;
  return above.right - above.left + space + width > widest * 0.98;
}

/** One short word above another says little: a list of words looks the same. */
const isPhrase = ({ text }: CellText) => text.includes(' ') || LINE_END_HYPHEN.test(text);

const widestCell = (lines: readonly ReadLine[], kind: HeaderRole) => Math.max(0, ...lines.map(({ parts: { [kind]: part } }) => (part ? part.right - part.left : 0)));

/** Fewer wrapped cells than this could look like one by chance. */
const ENOUGH_WRAPS = 3;

/**
 * Rows that wrap in both columns, or over many lines. A second line looks like a row of its own there, so it takes proof to join them: lines
 * of a row stand closer together than rows do, and nearly every line that is joined had no room left. Null without it.
 */
function rowsOfWraps(lines: readonly ReadLine[], height: number): Cells[] | null {
  const gaps = lines.slice(1).map((line, index) => lines[index]!.cells.y - line.cells.y);
  const sizes = [...gaps].sort((a, b) => a - b);
  for (let at = sizes.length - 1; at > 0; at--) {
    const [tight, wide] = [sizes[at - 1]!, sizes[at]!];
    if (tight > height * 1.5 || wide < tight * 1.12) continue;

    const groups: ReadLine[][] = [];
    lines.forEach((line, index) => {
      if (index > 0 && gaps[index - 1]! <= tight) groups.at(-1)!.push(line);
      else groups.push([line]);
    });
    const linesIn = (group: readonly ReadLine[], kind: HeaderRole) => group.filter(({ parts }) => parts[kind]).length;
    const inBoth = groups.some((group) => (linesIn(group, 'term') > 1 && linesIn(group, 'meaning') > 1) || linesIn(group, 'term') > 2 || linesIn(group, 'meaning') > 2);
    if (!inBoth || groups.some((group) => group.filter(({ cells }) => cells.article).length > 1)) continue;

    const widest = { term: widestCell(lines, 'term'), meaning: widestCell(lines, 'meaning') };
    let wraps = 0;
    let proven = 0;
    let phrases = 0;
    const rows = groups.map((group) => {
      const first = group[0]!.cells;
      const row: Cells = { y: group.at(-1)!.cells.y, term: '', article: '', meaning: '', plural: '', flags: [...new Set(group.flatMap(({ cells }) => cells.flags))] };
      if (group.length === 1) return first;
      for (const kind of ['term', 'article', 'meaning', 'plural'] as const) {
        const filled = group.filter(({ parts }) => parts[kind]);
        filled.forEach(({ cells, parts }, index) => {
          if (index === 0) return void (row[kind] = cells[kind]);
          if (kind === 'term' || kind === 'meaning') {
            wraps++;
            const above = filled[index - 1]!.parts[kind]!;
            if (continues(above, parts[kind]!, widest[kind], height)) {
              proven++;
              if (isPhrase(above)) phrases++;
            } else addFlag(row, 'split_row');
          }
          continueCell(row, kind, cells[kind]);
        });
      }
      return row;
    });
    if (proven < wraps * 0.8 || phrases < proven / 3) continue;
    if (phrases < ENOUGH_WRAPS) for (const row of rows) if (row.flags.includes('wrapped')) addFlag(row, 'split_row');
    return rows;
  }
  return null;
}

/** Without extra space between rows, a row wrapped in both columns cannot be told from two rows. Both are marked. */
function markSplitRows(lines: readonly ReadLine[], language: LearningLanguage, height: number): void {
  const widest = { term: widestCell(lines, 'term'), meaning: widestCell(lines, 'meaning') };
  lines.forEach((line, index) => {
    const above = lines[index - 1];
    if (!above || line.cells.article || rulesOf(language).splitTerm(line.cells.term).article || above.cells.y - line.cells.y > height * 1.6) return;
    const wrapped = (['term', 'meaning'] as const).every((kind) => above.parts[kind] && line.parts[kind] && isPhrase(above.parts[kind]) && continues(above.parts[kind], line.parts[kind], widest[kind], height));
    if (!wrapped) return;
    addFlag(above.cells, 'split_row');
    addFlag(line.cells, 'split_row');
  });
}

/**
 * Rebuilds rows from lines. A line holding text in one column only continues a wrapped cell, and
 * is marked so a person checks it. Lines that cannot be placed stay in as incomplete rows and the
 * review refuses them, except text standing clear above or below the table, such as page numbers.
 */
function rowsOfLines(lines: readonly Line[], columns: readonly Column[], limits: readonly number[], language: LearningLanguage, height: number): { rows: Cells[]; ignored: number } {
  const read = readCells(lines, columns, limits);
  const cells = read.map((line) => line.cells);

  const gaps: number[] = [];
  cells.forEach((cell, index) => {
    const next = cells[index + 1];
    if (next && cell.term && cell.meaning && next.term && next.meaning) gaps.push(cell.y - next.y);
  });
  const pitch = median(gaps, height * 1.6);
  const closeEnough = (gap: number) => gap < Math.min(height * 1.5, pitch * 0.95);
  const loneColumn = (cell: Cells) => {
    const filled = FILLED.filter((kind) => cell[kind]);
    return !cell.article && filled.length === 1 ? filled[0]! : null;
  };

  let start = 0;
  let end = cells.length;
  const complete = (cell: Cells) => Boolean(cell.term && cell.meaning);
  const firstComplete = cells.findIndex(complete);
  const lastComplete = cells.findLastIndex(complete);
  const standsClear = (cell: Cells, gap: number) => {
    const text = [cell.term, cell.article, cell.meaning, cell.plural].filter(Boolean);
    return text.length === 1 && (gap > pitch * 1.6 || NOISE.test(text[0]!));
  };
  if (firstComplete >= 0) {
    while (start < firstComplete && standsClear(cells[start]!, cells[start]!.y - cells[start + 1]!.y)) start++;
    while (end - 1 > lastComplete && standsClear(cells[end - 1]!, cells[end - 2]!.y - cells[end - 1]!.y)) end--;
  }
  const ignored = start + (cells.length - end);
  const table = read.slice(start, end);
  const wrapped = rowsOfWraps(table, height);
  if (wrapped) return { rows: wrapped, ignored };
  markSplitRows(table, language, height);

  const rows: Cells[] = [];
  for (let i = start; i < end; i++) {
    const cell = cells[i]!;
    const lone = loneColumn(cell);
    const previous = rows.at(-1);
    const next = i + 1 < end ? cells[i + 1] : undefined;
    if (lone) {
      const gapBefore = previous ? previous.y - cell.y : Infinity;
      const gapAfter = next ? cell.y - next.y : Infinity;
      // A centered row prints its first wrapped line above the others.
      if (next && !next[lone] && closeEnough(gapAfter) && gapAfter < gapBefore && (next.term || next.meaning)) {
        continueCell(next, lone, cell[lone]);
        continue;
      }
      if (previous && closeEnough(gapBefore)) {
        continueCell(previous, lone, cell[lone]);
        previous.y = cell.y;
        continue;
      }
    }
    rows.push(cell);
  }
  return { rows, ignored };
}

/** A column holding almost nothing but articles. */
function articleColumn(items: readonly PdfTextItem[], height: number): { center: number; top: number } | null {
  const articles = items.filter((item) => parseArticle(item.text, ALL_ARTICLES) !== undefined);
  if (articles.length < 5) return null;
  const middle = median(articles.map(centerOf), 0);
  const inColumn = articles.filter((item) => Math.abs(centerOf(item) - middle) < height * 2);
  if (inColumn.length / articles.length < 0.9) return null;
  return { center: middle, top: Math.max(...inColumn.map((item) => item.y)) + height * 0.5 };
}

/** A table without its own header, recognized by an article column between two others. */
function inferColumns(items: readonly PdfTextItem[], height: number): { columns: Column[]; top: number } | null {
  const found = articleColumn(items, height);
  if (!found) return null;
  const { center: middle, top } = found;
  const others = items.filter((item) => item.y <= top && Math.abs(centerOf(item) - middle) > height * 2);
  const left = others.filter((item) => centerOf(item) < middle);
  const right = others.filter((item) => centerOf(item) > middle);
  if (left.length === 0 || right.length === 0) return null;
  // Only letters that exist in one language can tell the columns apart.
  const count = (side: readonly PdfTextItem[], letters: RegExp) => side.reduce((sum, item) => sum + (item.text.match(letters)?.length ?? 0), 0);
  const turkishLetters = /[şğıİ]/gu;
  const germanLetters = /[äß]/gu;
  const swapped = count(left, turkishLetters) > count(right, turkishLetters) && count(right, germanLetters) >= count(left, germanLetters);
  const leftCenter = median(left.map(centerOf), 0);
  const rightCenter = median(right.map(centerOf), 0);
  return {
    columns: [
      { kind: swapped ? 'meaning' : 'term', center: leftCenter },
      { kind: 'article', center: middle },
      { kind: swapped ? 'term' : 'meaning', center: rightCenter },
    ],
    top,
  };
}

/**
 * A damaged header can miss a column that is plainly there; der would then end up in the meaning. The column lies
 * between two others, or under a header nobody could read.
 */
function withArticleColumn(table: readonly Column[], body: readonly Line[], height: number): Column[] {
  const items = body.flatMap((line) => line.items);
  const center = articleColumn(items, height)?.center;
  if (center === undefined) return [...table];
  const unread = table.find((column) => column.kind === 'ignore' && Math.abs(column.center - center) < height * 3);
  if (!unread && !inferColumns(items, height)) return [...table];
  return [...table.filter((column) => column !== unread), { kind: 'article', center }];
}

/** Letter-spaced headings arrive as S E L A M L A Ş M A, with a stray K . now and then. */
function collapseSpacedLetters(run: string): string {
  return run
    .trim()
    .split(/\s{2,}/u)
    .map((part) => {
      const tokens = part.split(' ');
      const single = tokens.filter((token) => [...token].length === 1).length;
      if (tokens.length < 2 || single / tokens.length < 0.7) return part;
      const dash = DASH.test(tokens[0]!) ? `${tokens.shift()} ` : '';
      return dash + tokens.join('');
    })
    .join(' ');
}

function headingOf(line: Line | undefined): string {
  if (!line) return '';
  const parts = [...line.items].sort((a, b) => a.x - b.x).map((item) => collapseSpacedLetters(item.text)).filter(Boolean);
  const joined: string[] = [];
  for (const part of parts) {
    const letters = part.match(LETTER)?.length ?? 0;
    if (letters === 1 && joined.length && !DASH.test(part[0]!)) joined[joined.length - 1] += part;
    else joined.push(part);
  }
  const heading = normalizeText(joined.join(' '));
  if (!/\p{L}{2}/u.test(heading) || hasUnreadableText(heading) || NOISE.test(heading)) return '';
  return heading;
}

const SEPARATED = /^(.+?)\s+[-–—=]\s+(.+)$/u;

/** A plain list such as Apfel - elma: only when nearly every line has that form, so prose never qualifies. */
function rowsOfPlainLines(lines: readonly Line[], language: LearningLanguage): { rows: Cells[]; ignored: number } | null {
  const read = lines.map((line) => ({ y: line.y, ...joinCell(line.items) }));
  const plain = withoutListMarks(read.map(({ text }) => text));
  const texts = read.map(({ y, unsure }, index) => ({ y, unsure, text: plain[index]! }));
  const pairs = texts.map(({ y, unsure, text }) => ({ y, unsure, match: SEPARATED.exec(text) })).filter((entry) => entry.match);
  if (pairs.length < 5 || pairs.length / lines.length < 0.7) return null;
  const rows = pairs.map(({ y, unsure, match }) => {
    const { article, term } = rulesOf(language).splitTerm(match![1]!);
    return { y, term: term, article: article ?? '', meaning: normalizeText(match![2]!), plural: '', flags: unsure ? ['check_text'] : [] };
  });
  return { rows, ignored: lines.length - pairs.length };
}

/** Moves an article out of the word column, and marks cells that look wrong without changing them. */
function finishRow(cell: Cells, language: LearningLanguage, hasArticleColumn: boolean, emptyIsSuspicious: boolean): Cells {
  const flags = [...cell.flags];
  let term = withoutPlaceholder(cell.term);
  let { article } = cell;
  if (DASH.test(article)) article = '';
  else if (!article && term) {
    const split = rulesOf(language).splitTerm(term);
    if (split.article) {
      term = split.term;
      article = split.article;
    } else if (hasArticleColumn && emptyIsSuspicious && cell.meaning) flags.push('article_missing');
  }
  if (article && /^\p{Ll}/u.test(term)) flags.push('article_lowercase');
  return { ...cell, term, article, meaning: withoutPlaceholder(cell.meaning), plural: withoutPlaceholder(cell.plural), flags };
}

/**
 * Turns page text into candidate rows. Nothing here reads a file or a database, so any source of
 * positioned text can use it. No row is dropped or corrected on a guess: what is uncertain carries
 * a flag or fails validation, and a person decides in the review.
 */
export function parseVocabularyPages(input: readonly PdfPageText[], language: LearningLanguage): PdfParseResult {
  const { pages, repairs } = repairGlyphs(input);
  const rows: PdfRow[] = [];
  const reports: PdfPageReport[] = [];
  let lastColumns: { tables: Column[][]; unclear: boolean } | null = null;

  const output = (pageNumber: number, cells: readonly Cells[], hasArticleColumn: boolean, startIndex: number, unclear = false) => {
    // A table that writes a dash for "none", or fills most of the column, means an empty cell lost something.
    const filled = cells.filter((cell) => cell.article).length;
    const emptyIsSuspicious = cells.some((cell) => DASH.test(cell.article)) || filled / cells.length >= 0.5;
    const terms = withoutListMarks(cells.map((cell) => cell.term));
    cells.forEach((cell, index) => {
      const { term, article, meaning, plural, flags } = finishRow({ ...cell, term: terms[index]! }, language, hasArticleColumn, emptyIsSuspicious);
      if (unclear) flags.push('columns_unclear');
      rows.push({ page: pageNumber, rowIndex: startIndex + index + 1, term, article, meaning, plural, flags });
    });
  };

  const printed: PageLines[] = pages.map(({ page, items }) => {
    const filled = items.filter((item) => item.text.trim());
    const height = median(filled.map((item) => item.height), 10);
    return { page, height, lines: linesOf(filled, height) };
  });
  const running = runningLines(printed, (line) => tablesInHeader(line, language).tables.length > 0);

  for (const { page, height, lines: all } of printed) {
    if (all.length === 0) {
      reports.push({ page, mode: 'no_text', rows: 0, ignoredLines: 0, skipped: [] });
      continue;
    }
    const lines = all.filter((line) => !running.has(line));
    const items = lines.flatMap((line) => line.items);
    let count = 0;
    let ignored = 0;

    const readTables = (body: readonly Line[], { tables, unclear }: { tables: readonly Column[][]; unclear: boolean }) => {
      const bodyItems = body.flatMap((line) => line.items);
      const starts = tables.map((table) => Math.min(...table.map((column) => column.center)));
      // Between side-by-side tables, the same search finds the gutter.
      const dividers = boundaries(tables.map((table, index) => ({ kind: 'term' as const, center: index === 0 ? table.at(-1)!.center : starts[index]! })), bodyItems);
      tables.forEach((table, index) => {
        const low = index === 0 ? -Infinity : dividers[index - 1]!;
        const high = index === tables.length - 1 ? Infinity : dividers[index]!;
        const inTable = (item: PdfTextItem) => centerOf(item) >= low && centerOf(item) < high;
        const scoped = withoutNumbering(body.map((line) => ({ y: line.y, items: line.items.filter(inTable) })).filter((line) => line.items.length > 0));
        const ordered = [...table].sort((a, b) => a.center - b.center);
        const limits = boundaries(ordered, scoped.flatMap((line) => line.items));
        const read = rowsOfLines(scoped, ordered, limits, language, height);
        output(page, read.rows, ordered.some((column) => column.kind === 'article'), count, unclear);
        count += read.rows.length;
        ignored += read.ignored;
      });
    };

    const headerAt = lines.flatMap((line, index) => {
      const header = tablesInHeader(line, language);
      return header.tables.length ? [{ index, line, ...header }] : [];
    });

    if (headerAt.length > 0) {
      const skipped = new Set<string>();
      headerAt.forEach(({ index, tables, unclear }, position) => {
        const nextHeader = headerAt[position + 1]?.index ?? lines.length;
        // A heading of the next table is not part of this one.
        const nextHeading = position + 1 < headerAt.length && nextHeader - 1 > index && headingOf(lines[nextHeader - 1]) ? nextHeader - 1 : nextHeader;
        const body = lines.slice(index + 1, nextHeading);
        // A damaged header can miss a column that is plainly there; der would then end up in the meaning.
        const complete = tables.length === 1 && !tables[0]!.some((column) => column.kind === 'article') ? [withArticleColumn(tables[0]!, body, height)] : tables;
        lastColumns = { tables: complete, unclear };
        readTables(body, lastColumns);
        for (const { name } of complete.flat()) if (name) skipped.add(name);
      });
      const belowHeader = all.filter((line) => running.has(line) && line.y < headerAt[0]!.line.y).length;
      reports.push({ page, mode: 'header', rows: count, ignoredLines: ignored + belowHeader, skipped: [...skipped] });
      continue;
    }

    const left = all.length - lines.length;
    // A long table may print its header on the first page only.
    if (lastColumns) {
      const previous: { tables: Column[][]; unclear: boolean } = lastColumns;
      const before = rows.length;
      const startCount = count;
      readTables(lines, previous);
      const added = rows.slice(before);
      // Two lists side by side could fill any two columns, so an article column must be filled as well.
      const whole = added.filter((row) => row.term && row.meaning).length;
      const needsArticles = previous.tables.some((table) => table.some((column) => column.kind === 'article'));
      const dashes = items.filter((item) => DASH.test(item.text.trim())).length;
      const articles = added.filter((row) => row.article).length + dashes;
      const bulleted = items.filter((item) => /^[•·▪◦]/u.test(item.text.trim())).length > added.length / 2;
      if (added.length > 0 && !bulleted && whole / added.length >= 0.6 && (!needsArticles || articles / added.length >= 0.6)) {
        reports.push({ page, mode: 'inherited', rows: count, ignoredLines: ignored + left, skipped: [] });
        continue;
      }
      rows.length = before;
      count = startCount;
      ignored = 0;
    }

    const unnumbered = withoutNumbering(lines);
    const inferred = inferColumns(unnumbered.flatMap((line) => line.items), height);
    if (inferred) {
      const body = unnumbered.filter((line) => line.y <= inferred.top);
      const limits = boundaries([...inferred.columns].sort((a, b) => a.center - b.center), body.flatMap((line) => line.items));
      const read = rowsOfLines(body, [...inferred.columns].sort((a, b) => a.center - b.center), limits, language, height);
      output(page, read.rows, true, 0);
      lastColumns = { tables: [inferred.columns], unclear: false };
      reports.push({ page, mode: 'inferred', rows: read.rows.length, ignoredLines: read.ignored + all.length - body.length, skipped: [] });
      continue;
    }

    const plain = rowsOfPlainLines(lines, language);
    if (plain) {
      output(page, plain.rows, false, 0);
      reports.push({ page, mode: 'lines', rows: plain.rows.length, ignoredLines: plain.ignored + left, skipped: [] });
      continue;
    }

    reports.push({ page, mode: 'no_table', rows: 0, ignoredLines: all.length, skipped: [] });
  }

  return { rows, pages: reports, repairs };
}
