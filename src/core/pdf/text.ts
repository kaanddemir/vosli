import { normalizeText } from '../identity';

/** One run of text on a page, measured with y growing upward. */
export interface PdfTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  font: string;
}

/** The text of one cell on one line, and what was uncertain about putting it together. */
export interface CellText {
  text: string;
  /** The text may differ from what is printed: check_text asks a person to compare. */
  unsure: boolean;
  /** The widest empty stretch between two runs, in letter heights. */
  gap: number;
  left: number;
  right: number;
}

/** Soft hyphens and the like carry no meaning. Joiners do in Persian and Hindi, but never beside a Latin letter. */
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]|(?<=\p{Script=Latin})[\u200c\u200d]|[\u200c\u200d](?=\p{Script=Latin})/gu;
export const withoutInvisible = (text: string): string => text.replace(INVISIBLE, '').normalize('NFC');

const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/gu;
/** Text with a direction of its own that is not right-to-left. A number is read this way inside Arabic too. */
const LTR = /[\p{L}\p{N}]/gu;
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const isRtl = (text: string) => count(text, RTL) * 2 > count(text, LTR);
const hasDirection = (text: string) => count(text, LTR) > 0;

/** Shapes of a letter that some PDFs store in place of the letter itself, and Kangxi radicals that stand for a character. */
const SHAPES = /[\u2f00-\u2fd5\ufb1d-\ufdff\ufe70-\ufefc]+/gu;
const ARABIC_SHAPE = /[\ufb50-\ufdff\ufe70-\ufefc]/u;
/** Drawn alike for yeh in Arabic and Persian, and for the two letters heh. A PDF of shapes does not say which was meant. */
const SHARED_SHAPE = /[\ufba6-\ufbad\ufbfc-\ufbff]/u;
/** These never join the next letter, so a new run after one says nothing. */
const ENDS_OPEN = /[اأإآدذرزژوؤةىء]$/u;
/** Lam-alef is one sign, and its two letters can come out swapped. At the start of a word it is the article. */
const SWAPPED_LIGATURE = /\p{Script=Arabic}ال/u;
/** Radicals with no certain character, and a word that begins with a mark that belongs on a letter. */
const DAMAGED = /[\u2e80-\u2eff]|(?:^|\s)\p{M}/u;
/** Thai am is stored as two marks when a tone stands between them. */
const THAI_AM = /\u0e4d([\u0e48-\u0e4b]?)\u0e32/gu;

/** Runs in reading order. A run against the direction of the cell, such as a name inside Arabic, keeps its own order. */
function inReadingOrder(items: readonly PdfTextItem[], rtl: boolean): PdfTextItem[] {
  const sorted = [...items].sort((a, b) => (rtl ? b.x + b.width - (a.x + a.width) : a.x - b.x));
  const ordered: PdfTextItem[] = [];
  let against: PdfTextItem[] = [];
  for (const item of sorted) {
    if (hasDirection(item.text) && isRtl(item.text) !== rtl) {
      against.unshift(item);
      continue;
    }
    ordered.push(...against, item);
    against = [];
  }
  return [...ordered, ...against];
}

/** Runs inside one cell: a gap narrower than a space means one word was cut in two. */
export function joinCell(items: readonly PdfTextItem[]): CellText {
  const filled = items.filter((item) => item.text.trim());
  const left = Math.min(...filled.map((item) => item.x));
  const right = Math.max(...filled.map((item) => item.x + item.width));
  const raw = filled.map((item) => item.text).join('');
  const shapes = ARABIC_SHAPE.test(raw);
  let unsure = SHARED_SHAPE.test(raw) || (shapes && raw.includes('ھ'));

  let text = '';
  let gap = 0;
  let previous: PdfTextItem | undefined;
  for (const item of inReadingOrder(filled, isRtl(raw))) {
    const part = item.text.trim();
    const space = previous ? Math.max(previous.x, item.x) - Math.min(previous.x + previous.width, item.x + item.width) : 0;
    const touching = previous !== undefined && space < item.height * 0.12;
    if (previous) gap = Math.max(gap, space / (item.height || 1));
    // Two halves of a Persian word that touch without joining had an invisible separator, which the file does not give.
    if (touching && !shapes && isRtl(part) && [...part].length > 1 && count(previous!.text, RTL) > 1 && !ENDS_OPEN.test(text)) unsure = true;
    text += !previous || touching ? part : ` ${part}`;
    previous = item;
  }
  text = normalizeText(text.replace(SHAPES, (run) => run.normalize('NFKC')).replace(THAI_AM, '$1\u0e33'));
  if (DAMAGED.test(text) || (!shapes && SWAPPED_LIGATURE.test(text))) unsure = true;
  return { text, unsure, gap, left, right };
}
