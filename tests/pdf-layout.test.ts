import { describe, expect, it } from 'vitest';
import { parseVocabularyPages, repairGlyphs, type PdfPageText, type PdfRow, type PdfTextItem } from '../src/core/pdf/layout';
import { reviewRows, blankDraft, needsAttention } from '../src/core/importReview';

const item = (text: string, x: number, y: number, extra: Partial<PdfTextItem> = {}): PdfTextItem => ({ text, x, y, width: text.length * 5, height: 10, font: 'f', ...extra });
const centered = (text: string, cx: number, y: number, extra: Partial<PdfTextItem> = {}) => item(text, cx - (text.length * 5) / 2, y, extra);
const COLS = { de: 140, art: 310, tr: 460 };
const header = (y = 700) => [centered('ALMANCA', COLS.de, y), centered('artikel', COLS.art, y), centered('türkçe', COLS.tr, y)];
const row = (de: string, art: string, tr: string, y: number) => [de && centered(de, COLS.de, y), art && centered(art, COLS.art, y), tr && centered(tr, COLS.tr, y)].filter(Boolean) as PdfTextItem[];
const table = (rows: readonly (readonly [string, string, string])[], top = 700, pitch = 17) => rows.flatMap(([de, art, tr], index) => row(de, art, tr, top - pitch * (index + 1)));
const page = (items: PdfTextItem[], number = 1): PdfPageText => ({ page: number, items });
const triple = (rows: readonly PdfRow[]) => rows.map((r) => [r.term, r.article || '-', r.meaning]);
const SAMPLE = [['Apfel', 'der', 'elma'], ['essen', '-', 'yemek'], ['Bär', 'der', 'ayı'], ['Straße', 'die', 'cadde, yol'], ['Haus', 'das', 'ev'], ['Was?', '-', 'Ne?']] as const;

describe('reading a table', () => {
  it('reads a table of the language the workspace learns', () => {
    const items = [centered('English', COLS.de, 700), centered('Deutsch', COLS.tr, 700), ...row('apple', '', 'Apfel', 683), ...row('house', '', 'Haus', 666)];
    expect(triple(parseVocabularyPages([page(items)], 'en').rows)).toEqual([['apple', '-', 'Apfel'], ['house', '-', 'Haus']]);
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual([['Apfel', '-', 'apple'], ['Haus', '-', 'house']]);
  });

  it('finds rows from a header', () => {
    const result = parseVocabularyPages([page([...header(), ...table(SAMPLE)])], 'de');
    expect(triple(result.rows)).toEqual(SAMPLE);
    expect(result.pages[0]).toMatchObject({ mode: 'header', rows: 6 });
    expect(result.rows[0]).toMatchObject({ page: 1, rowIndex: 1 });
  });

  it('does not depend on stream order', () => {
    const items = [...header(), ...table(SAMPLE)];
    const shuffled = items.map((value, index) => [(index * 7919) % 101, value] as const).sort((a, b) => a[0] - b[0]).map(([, value]) => value);
    expect(triple(parseVocabularyPages([page(shuffled)], 'de').rows)).toEqual(SAMPLE);
  });

  it('survives small vertical and horizontal jitter', () => {
    let seed = 7;
    const shake = () => ((seed = (seed * 16807) % 2147483647) % 1000) / 1000 - 0.5;
    const items = [...header(), ...table(SAMPLE)].map((value) => ({ ...value, y: value.y + shake() * 4, x: value.x + shake() * 20 }));
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual(SAMPLE);
  });

  it('holds at any page scale', () => {
    const items = [...header(), ...table(SAMPLE)].map((value) => ({ ...value, x: value.x * 0.25, y: value.y * 0.25, width: value.width * 0.25, height: value.height * 0.25 }));
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual(SAMPLE);
  });

  it('follows the header when columns come in another order', () => {
    const items = [centered('türkçe', 140, 700), centered('artikel', 310, 700), centered('ALMANCA', 460, 700), ...SAMPLE.flatMap(([de, art, tr], index) => [centered(tr, 140, 683 - index * 17), centered(art, 310, 683 - index * 17), centered(de, 460, 683 - index * 17)])];
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual(SAMPLE);
  });

  it('keeps long left-aligned cells in their own column', () => {
    const long = 'Donaudampfschifffahrtsgesellschaft';
    const items = [item('Almanca', 50, 700), item('Artikel', 300, 700), item('Türkçe', 380, 700), item(long, 50, 683), item('die', 300, 683), item('uzun bir şirket adının Türkçe karşılığı', 380, 683), item('Apfel', 50, 666), item('der', 300, 666), item('elma', 380, 666)];
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual([[long, 'die', 'uzun bir şirket adının Türkçe karşılığı'], ['Apfel', 'der', 'elma']]);
  });

  it('reads a table with two columns, taking the article from the word', () => {
    const items = [centered('Almanca', 140, 700), centered('Türkçe', 460, 700), centered('der Apfel', 140, 683), centered('elma', 460, 683), centered('essen', 140, 666), centered('yemek', 460, 666)];
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual([['Apfel', 'der', 'elma'], ['essen', '-', 'yemek']]);
  });

  it('finds an article column its damaged header does not name, instead of mixing it into the meaning', () => {
    const items = [centered('ALMANCA', COLS.de, 700), centered('art\u0015kel', COLS.art, 700), centered('türkçe', COLS.tr, 700), ...table(SAMPLE)];
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual(SAMPLE);
  });

  it('reads a plural column', () => {
    const items = [centered('Almanca', 100, 700), centered('Artikel', 220, 700), centered('Türkçe', 340, 700), centered('Çoğul', 460, 700), centered('Apfel', 100, 683), centered('der', 220, 683), centered('elma', 340, 683), centered('Äpfel', 460, 683)];
    expect(parseVocabularyPages([page(items)], 'de').rows[0]).toMatchObject({ term: 'Apfel', plural: 'Äpfel' });
  });

  it('reads two tables printed side by side, left one first', () => {
    const heads = [centered('Almanca', 80, 700), centered('Artikel', 170, 700), centered('Türkçe', 240, 700), centered('Almanca', 340, 700), centered('Artikel', 430, 700), centered('Türkçe', 510, 700)];
    const cell = (de: string, a: string, tr: string, base: number, y: number) => [centered(de, base, y), centered(a, base + 90, y), centered(tr, base + 160, y)];
    const items = [...heads, ...cell('Apfel', 'der', 'elma', 80, 683), ...cell('Haus', 'das', 'ev', 340, 683), ...cell('Birne', 'die', 'armut', 80, 666), ...cell('Kind', 'das', 'çocuk', 340, 666)];
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual([['Apfel', 'der', 'elma'], ['Birne', 'die', 'armut'], ['Haus', 'das', 'ev'], ['Kind', 'das', 'çocuk']]);
  });

  it('joins a word cut into runs, and keeps spaces between words', () => {
    const items = [...header(), item('Kranken', 100, 683, { width: 35 }), item('haus', 135, 683, { width: 20 }), centered('das', 310, 683), item('Auf', 440, 683, { width: 15 }), item('Wiedersehen', 458, 683, { width: 55 })];
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual([['Krankenhaus', 'das', 'Auf Wiedersehen']]);
  });

  it('continues over pages that repeat no header', () => {
    const second = page(table([['Haus', 'das', 'ev'], ['essen', '-', 'yemek'], ['Kind', 'das', 'çocuk']], 800), 2);
    const result = parseVocabularyPages([page([...header(), ...table(SAMPLE)]), second], 'de');
    expect(result.pages[1]).toMatchObject({ mode: 'inherited', rows: 3 });
    expect(result.rows.filter((r) => r.page === 2).map((r) => r.term)).toEqual(['Haus', 'essen', 'Kind']);
  });

  it('finds columns without any header from the article column', () => {
    const result = parseVocabularyPages([page(table(SAMPLE))], 'de');
    expect(result.pages[0]!.mode).toBe('inferred');
    expect(triple(result.rows)).toEqual(SAMPLE);
  });

  it('recognizes Turkish on the left when there is no header to say so', () => {
    const items = SAMPLE.flatMap(([de, art, tr], index) => [centered(tr, 140, 683 - index * 17), centered(art, 310, 683 - index * 17), centered(de, 460, 683 - index * 17)]);
    expect(triple(parseVocabularyPages([page(items)], 'de').rows)).toEqual(SAMPLE);
  });

  it('reads a plain list only when nearly every line has that form', () => {
    const list = ['der Apfel - elma', 'essen - yemek', 'die Birne - armut', 'das Haus = ev', 'gut – iyi', 'Lektion'].map((text, index) => item(text, 50, 700 - index * 15));
    const result = parseVocabularyPages([page(list)], 'de');
    expect(result.pages[0]).toMatchObject({ mode: 'lines', rows: 5, ignoredLines: 1 });
    expect(result.rows[0]).toMatchObject({ term: 'Apfel', article: 'der', meaning: 'elma' });
  });
});

describe('text that is not a table', () => {
  it('refuses prose, even with dashes in it', () => {
    const prose = ['Liebe Leute, es freut mich - wirklich!', 'In meiner Freizeit gehe ich oft ins Kino.', 'Das Wetter war heute sehr schön und', 'wir haben uns wirklich gut amüsiert.', 'Ich mag es, neue Filme anzuschauen.', 'Bis bald - euer Max', 'Das ist alles.'].map((text, index) => item(text, 50, 700 - index * 15));
    expect(parseVocabularyPages([page(prose)], 'de').pages[0]).toMatchObject({ mode: 'no_table', rows: 0 });
  });

  it('does not read a bulleted names page as a continued table', () => {
    const names = ['Adolf', 'Bruno', 'Clara', 'Dora', 'Emil', 'Frieda'].flatMap((name, index) => [item('•', 79, 600 - index * 12), item(name, 91, 600 - index * 12), item('•', 400, 600 - index * 12), item(`${name}a`, 412, 600 - index * 12)]);
    const result = parseVocabularyPages([page([...header(), ...table(SAMPLE)]), page(names, 2)], 'de');
    expect(result.pages[1]).toMatchObject({ mode: 'no_table', rows: 0 });
    expect(result.rows).toHaveLength(6);
  });

  it('reports a page without text', () => {
    expect(parseVocabularyPages([page([])], 'de').pages[0]).toMatchObject({ mode: 'no_text' });
  });

  it('leaves page numbers and footers out, and says so', () => {
    const result = parseVocabularyPages([page([...header(), ...table(SAMPLE), centered('3', COLS.art, 40), centered('www.example.com', COLS.de, 25)])], 'de');
    expect(result.rows).toHaveLength(6);
    expect(result.pages[0]!.ignoredLines).toBe(2);
  });
});

describe('uncertain rows stay visible', () => {
  it('merges a wrapped meaning and marks it', () => {
    const rows = parseVocabularyPages([page([...header(), ...row('Apfel', 'der', 'elma', 683), centered('(meyve)', COLS.tr, 672), ...row('Haus', 'das', 'ev', 649), ...row('Kind', 'das', 'çocuk', 632)])], 'de').rows;
    expect(rows[0]).toMatchObject({ meaning: 'elma (meyve)', flags: ['wrapped'] });
    expect(rows).toHaveLength(3);
  });

  it('merges a wrapped word', () => {
    const rows = parseVocabularyPages([page([...header(), ...row('Donaudampf', 'die', 'şirket', 683), centered('schifffahrt', COLS.de, 672), ...row('Haus', 'das', 'ev', 649), ...row('Kind', 'das', 'çocuk', 632)])], 'de').rows;
    // A cut with no hyphen could be two words, so a person is asked.
    expect(rows[0]).toMatchObject({ term: 'Donaudampf schifffahrt', flags: ['wrapped', 'wrapped_word'] });
  });

  const wrappedGerman = (first: string, second: string) => parseVocabularyPages([page([...header(), ...row(first, 'das', 'şirket', 683), centered(second, COLS.de, 672), ...row('Haus', 'das', 'ev', 649), ...row('Kind', 'das', 'çocuk', 632)])], 'de').rows[0]!;

  it('removes a hyphen that only marked the line end', () => {
    expect(wrappedGerman('Kranken-', 'haus')).toMatchObject({ term: 'Krankenhaus', flags: ['wrapped', 'dehyphenated'] });
  });

  it('keeps a hyphen that belongs to the text', () => {
    expect(wrappedGerman('Baden-', 'Württemberg').term).toBe('Baden- Württemberg');
    expect(wrappedGerman('Vor-', 'und Nachname').term).toBe('Vor- und Nachname');
  });

  it('removes a line-end hyphen in a meaning too', () => {
    const rows = parseVocabularyPages([page([...header(), ...row('Apfel', 'der', 'meyve-', 683), centered('lerin kralı', COLS.tr, 672), ...row('Haus', 'das', 'ev', 649), ...row('Kind', 'das', 'çocuk', 632)])], 'de').rows;
    expect(rows[0]).toMatchObject({ meaning: 'meyvelerin kralı', flags: ['wrapped', 'dehyphenated'] });
  });

  it('does not ask about a wrapped phrase of capitalized words', () => {
    expect(wrappedGerman('Auf', 'Wiedersehen').flags).toEqual(['wrapped']);
  });

  it('merges a centered row whose first wrapped line is printed above the word', () => {
    const rows = parseVocabularyPages([page([...header(), ...row('Apfel', 'der', 'elma', 683), centered('ilk satır', COLS.tr, 660), ...row('Haus', 'das', '', 654), centered('ikinci satır', COLS.tr, 648), ...row('Kind', 'das', 'çocuk', 632)])], 'de').rows;
    expect(rows.map((r) => r.term)).toEqual(['Apfel', 'Haus', 'Kind']);
    expect(rows[1]).toMatchObject({ meaning: 'ilk satır ikinci satır', flags: ['wrapped'] });
  });

  it('keeps a row with a missing meaning, which the review then refuses', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Apfel', 'der', 'elma'], ['Birne', 'die', ''], ['Haus', 'das', 'ev']])])], 'de').rows;
    expect(rows.map((r) => r.meaning)).toEqual(['elma', '', 'ev']);
    const [, birne] = reviewRows(rows.map((r, index) => blankDraft(String(index), r.rowIndex, { term: r.term, article: r.article, meaning: r.meaning })), [], 'de');
    expect(birne!.status).toMatchObject({ kind: 'invalid', errors: ['meaning_missing'] });
  });

  it('keeps a row with a missing word', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Apfel', 'der', 'elma'], ['', 'die', 'armut'], ['Haus', 'das', 'ev']])])], 'de').rows;
    expect(rows[1]).toMatchObject({ term: '', article: 'die', meaning: 'armut' });
  });

  it('warns when an article cell is empty in a table that writes dashes', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Apfel', 'der', 'elma'], ['essen', '-', 'yemek'], ['Birne', '', 'armut']])])], 'de').rows;
    expect(rows[2]).toMatchObject({ article: '', flags: ['article_missing'] });
    expect(rows[1]!.flags).toEqual([]);
  });

  it('warns about an empty article cell in a table of nouns only', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Apfel', 'der', 'elma'], ['Haus', 'das', 'ev'], ['Birne', '', 'armut']])])], 'de').rows;
    expect(rows[2]!.flags).toEqual(['article_missing']);
  });

  it('warns about an article before a lowercase word, without changing either', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['apfel', 'der', 'elma']])])], 'de').rows;
    expect(rows[0]).toMatchObject({ term: 'apfel', article: 'der', flags: ['article_lowercase'] });
  });

  it('never corrects a suspicious article from the source', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Geldautomat', 'das', 'ATM'], ['Moos', 'der', 'yosun'], ['Chor', 'das', 'koro']])])], 'de').rows;
    expect(triple(rows)).toEqual([['Geldautomat', 'das', 'ATM'], ['Moos', 'der', 'yosun'], ['Chor', 'das', 'koro']]);
    expect(rows.every((r) => r.flags.length === 0)).toBe(true);
  });

  it('passes on an article cell it does not know, for the review to refuse', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Apfel', 'dem', 'elma']])])], 'de').rows;
    expect(needsAttention(reviewRows([blankDraft('1', 1, { term: rows[0]!.term, article: rows[0]!.article, meaning: rows[0]!.meaning })], [], 'de')[0]!.status)).toBe(true);
  });
});

describe('repairing the Turkish i', () => {
  const words = (ctrl: string) => [`L${ctrl}ebe`, 'kadın', 'aşk', `Z${ctrl}el`, 'açık', `v${ctrl}el`, 'kısa'].map((text, index) => item(text, 50, 700 - index * 12));

  it('repairs the one unmapped character, whichever code it has', () => {
    for (const ctrl of ['\u001e', '\u001f', '\u001c']) {
      const { pages, repairs } = repairGlyphs([page(words(ctrl))]);
      expect(pages[0]!.items[0]!.text).toBe('Liebe');
      expect(repairs).toEqual([{ font: 'f', code: ctrl.codePointAt(0), count: 3 }]);
    }
  });

  it('leaves a font with two unmapped characters alone', () => {
    const { pages, repairs } = repairGlyphs([page([...words('\u001e'), item('\u0015a', 50, 500)])]);
    expect(repairs).toEqual([]);
    expect(pages[0]!.items[0]!.text).toBe('L\u001eebe');
  });

  it('leaves a font that also has a real i alone', () => {
    const { pages, repairs } = repairGlyphs([page([...words('\u001e'), item('ich', 50, 500)])]);
    expect(repairs).toEqual([]);
    expect(pages[0]!.items[0]!.text).toBe('L\u001eebe');
  });

  it('leaves a font without Turkish letters alone: it is not this problem', () => {
    const { repairs } = repairGlyphs([page([item('Haus\u001e', 50, 700), item('Apfel', 50, 680)])]);
    expect(repairs).toEqual([]);
  });

  it('judges each font on its own', () => {
    const { pages } = repairGlyphs([page([...words('\u001e'), item('Ka\u0015um', 50, 500, { font: 'other' })])]);
    expect(pages[0]!.items[0]!.text).toBe('Liebe');
    expect(pages[0]!.items.at(-1)!.text).toBe('Ka\u0015um');
  });

  it('leaves what cannot be repaired for the review to refuse', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['L\u001ebe\u0015', 'die', 'aşk']])])], 'de').rows;
    const [reviewed] = reviewRows([blankDraft('1', 1, { term: rows[0]!.term, article: rows[0]!.article, meaning: rows[0]!.meaning })], [], 'de');
    expect(reviewed!.status).toMatchObject({ kind: 'invalid', errors: ['unreadable'] });
  });

  it('keeps German and Turkish letters, and composes decomposed ones', () => {
    const letters = 'ÄÖÜäöüß şŞğĞıİçÇ';
    const rows = parseVocabularyPages([page([...header(), ...table([['Müller', 'der', letters]])])], 'de').rows;
    expect(rows[0]).toMatchObject({ term: 'Müller', meaning: letters });
  });

  it('removes invisible soft hyphens', () => {
    const rows = parseVocabularyPages([page([...header(), ...table([['Kran­ken', '-', 'hasta']])])], 'de').rows;
    expect(rows[0]!.term).toBe('Kranken');
  });
});

describe('headings', () => {
  it('never reads the heading above a table as a row, letter-spaced or not', () => {
    const heading = [item('T E L A F F U Z', 42, 730), item('- D I E', 127, 730), item('A U S S P R A C H E', 170, 730)];
    const result = parseVocabularyPages([page([item('www.example.com', 42, 790), ...heading, ...header(), ...table(SAMPLE)])], 'de');
    expect(triple(result.rows)).toEqual(SAMPLE);
    expect(result.rows.every((row) => row.flags.length === 0)).toBe(true);
  });

  it('reads the same rows with a heading repeated on every page as without one', () => {
    const plain = parseVocabularyPages([page([...header(), ...table(SAMPLE)], 1), page([...header(), ...table(SAMPLE)], 2)], 'de');
    const headed = parseVocabularyPages([1, 2].map((n) => page([item('Lektion 1', 42, 730), ...header(), ...table(SAMPLE)], n)), 'de');
    expect(headed.rows).toEqual(plain.rows);
  });

  it('ends a table at the heading of the next one, also on one page', () => {
    const first = table(SAMPLE.slice(0, 2));
    const secondTop = 620;
    const result = parseVocabularyPages([page([item('Lektion 1', 42, 730), ...header(), ...first, item('Lektion 2', 42, secondTop + 30), ...header(secondTop), ...table(SAMPLE.slice(2, 4), secondTop)])], 'de');
    expect(result.rows.map((r) => r.term)).toEqual(['Apfel', 'essen', 'Bär', 'Straße']);
    expect(result.rows.every((row) => row.flags.length === 0)).toBe(true);
  });
});

describe('columns beside the words', () => {
  const columns = (xs: readonly number[], lines: readonly (readonly string[])[], pitch = 20) => lines.flatMap((cells, index) => cells.flatMap((text, column) => (text ? [item(text, xs[column]!, 700 - pitch * index)] : [])));
  const read = (xs: readonly number[], lines: readonly (readonly string[])[], language: 'de' | 'en' | 'other' = 'de') => parseVocabularyPages([page(columns(xs, lines))], language);

  it('leaves out numbers, pronunciation and examples, and names what it left out', () => {
    const result = read([40, 90, 220, 320, 440], [['Nr.', 'Deutsch', 'Aussprache', 'Türkçe', 'Beispiel'], ['1', 'der Apfel', 'apfel', 'elma', 'Der Apfel ist rot.'], ['2', 'laufen', 'laufen', 'koşmak', 'Wir laufen.']]);
    expect(triple(result.rows)).toEqual([['Apfel', 'der', 'elma'], ['laufen', '-', 'koşmak']]);
    expect(result.pages[0]!.skipped).toEqual(['Nr.', 'Aussprache', 'Beispiel']);
  });

  it('leaves out numbers without a header', () => {
    const rows = read([40, 90, 300], [['', 'Deutsch', 'Türkçe'], ['1.', 'laufen', 'koşmak'], ['2.', 'essen', 'yemek'], ['3.', 'gehen', 'gitmek']]).rows;
    expect(rows.map((row) => row.term)).toEqual(['laufen', 'essen', 'gehen']);
  });

  it('keeps numbers that are the words', () => {
    const rows = read([40, 300], [['Deutsch', 'Türkçe'], ['1', 'bir'], ['2', 'iki'], ['3', 'üç']]).rows;
    expect(rows.map((row) => row.term)).toEqual(['1', '2', '3']);
  });

  it('marks every row that holds a column nobody named', () => {
    const rows = read([40, 200, 380], [['Deutsch', 'Türkçe'], ['laufen', 'koşmak', 'Wir laufen.'], ['essen', 'yemek', 'Wir essen.'], ['Auf dem Land', 'uzun bir anlam bu burada yazan', 'Ja.']]).rows;
    expect(rows.every((row) => row.flags.includes('merged_cells'))).toBe(true);
  });

  it('marks rows when the header does not say which language is learned', () => {
    const rows = read([40, 300], [['Türkçe', 'Français'], ['elma', 'pomme']], 'other').rows;
    expect(rows[0]!.flags).toEqual(['columns_unclear']);
    expect(read([40, 300], [['Kelime', 'Anlam'], ['pomme', 'elma']], 'other').rows[0]!.flags).toEqual([]);
  });

  it('empties a plural that is only a dash', () => {
    const rows = read([40, 180, 300], [['Wort', 'Plural', 'Bedeutung'], ['Milch', '–', 'süt'], ['Haus', 'Häuser', 'ev']]).rows;
    expect(rows.map((row) => row.plural)).toEqual(['', 'Häuser']);
  });

  it('takes no article off an English title', () => {
    expect(read([40, 300], [['English', 'Turkish'], ['Die Hard', 'Zor Ölüm']], 'en').rows[0]).toMatchObject({ term: 'Die Hard', article: '' });
  });

  it('reads a numbered list', () => {
    const list = ['der Apfel - elma', 'essen - yemek', 'die Birne - armut', 'das Haus - ev', 'gut - iyi'].map((text, index) => item(`${index + 1}. ${text}`, 50, 700 - index * 15));
    expect(parseVocabularyPages([page(list)], 'de').rows.map((row) => row.term)).toEqual(['Apfel', 'essen', 'Birne', 'Haus', 'gut']);
  });
});

describe('rows that wrap in both columns', () => {
  /** Each row is a list of lines, each line a word and a meaning. */
  const wrapped = (rows: readonly (readonly (readonly [string, string])[])[], lineGap: number, rowGap: number) => {
    const items = [item('Deutsch', 50, 760), item('Türkçe', 300, 760)];
    let y = 760 - rowGap;
    for (const lines of rows) {
      lines.forEach(([term, meaning], index) => {
        if (term) items.push(item(term, 50, y - lineGap * index));
        if (meaning) items.push(item(meaning, 300, y - lineGap * index));
      });
      y -= lineGap * (lines.length - 1) + rowGap;
    }
    return parseVocabularyPages([page(items)], 'de').rows;
  };
  const LONG = [
    [['sich um eine Stelle', 'bir iş pozisyonuna'], ['bewerben', 'başvurmak']],
    [['laufen', 'koşmak']],
    [['bei der Arbeit im', 'bahçedeki işinde'], ['Garten helfen', 'yardım etmek']],
    [['einen neuen Termin', 'doktordan randevu'], ['vereinbaren', 'almak']],
    [['essen', 'yemek']],
  ] as const;

  it('joins them when lines of a row stand closer than rows do', () => {
    const rows = wrapped(LONG, 12, 19);
    expect(rows.map((row) => [row.term, row.meaning])).toEqual([['sich um eine Stelle bewerben', 'bir iş pozisyonuna başvurmak'], ['laufen', 'koşmak'], ['bei der Arbeit im Garten helfen', 'bahçedeki işinde yardım etmek'], ['einen neuen Termin vereinbaren', 'doktordan randevu almak'], ['essen', 'yemek']]);
    expect(rows.some((row) => row.flags.includes('split_row'))).toBe(false);
  });

  it('marks them when nothing tells a line from a row, and joins nothing', () => {
    const rows = wrapped(LONG, 14, 14);
    expect(rows).toHaveLength(8);
    expect(rows.filter((row) => row.flags.includes('split_row')).map((row) => row.term)).toEqual(['sich um eine Stelle', 'bewerben', 'bei der Arbeit im', 'Garten helfen', 'einen neuen Termin', 'vereinbaren']);
  });

  it('never joins short words printed in groups', () => {
    const groups = [[['Apfel', 'elma'], ['Birne', 'armut']], [['Haus', 'ev'], ['Wohnung', 'daire']], [['gut', 'iyi'], ['schlecht', 'kötü']]] as const;
    const rows = wrapped(groups, 12, 22);
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.flags.length === 0)).toBe(true);
  });
});

describe('headers and footers of a file', () => {
  const footed = (footer: (n: number) => PdfTextItem[]) => parseVocabularyPages([1, 2, 3].map((n) => page([...header(), ...table(SAMPLE), ...footer(n)], n)), 'de');

  it('leaves out a footer that would read as a word and its meaning', () => {
    const result = footed((n) => [centered('Lektion 3 Essen', COLS.de, 40), centered(`Seite ${n} / 3`, COLS.tr, 40)]);
    expect(result.rows).toHaveLength(18);
    expect(result.pages.every((report) => report.ignoredLines === 1)).toBe(true);
    expect(footed((n) => [centered('Kurs', COLS.de, 40), centered(String(n), COLS.tr, 40)]).rows).toHaveLength(18);
  });

  it('keeps a row that comes back at the same place on another page', () => {
    const result = parseVocabularyPages([1, 2].map((n) => page([...header(), ...table(SAMPLE)], n)), 'de');
    expect(result.rows).toHaveLength(12);
  });
});

describe('scripts', () => {
  const word = (items: PdfTextItem[]) => parseVocabularyPages([page([item('Word', 50, 700), item('Meaning', 300, 700), ...items, item('x', 300, 680)])], 'other').rows[0]!;
  const runs = (...parts: (readonly [string, number, number])[]) => parts.map(([text, x, width]) => item(text, x, 680, { width }));

  it('reads right-to-left words from the right', () => {
    expect(word(runs(['טוב', 50, 17], ['בוקר', 70, 23]))).toMatchObject({ term: 'בוקר טוב', flags: [] });
    expect(word(runs(['الخير', 50, 20], ['صباح', 73, 23]))).toMatchObject({ term: 'صباح الخير', flags: [] });
  });

  it('keeps a Latin name inside right-to-left text in its own order', () => {
    expect(word(runs(['New', 50, 15], ['York', 68, 20], ['אני גר עכשיו ב', 91, 70])).term).toBe('אני גר עכשיו ב New York');
  });

  it('turns stored letter shapes back into letters', () => {
    expect(word(runs(['ب', 50, 9], ['ﺎ', 59, 3], ['ﺗ', 62, 3], ['ﻛ', 65, 5]))).toMatchObject({ term: 'كتاب', flags: [] });
  });

  it('marks a word whose letters the file leaves open', () => {
    expect(word(runs(['ﺮ', 50, 5], ['ﯿ', 55, 3], ['ﺧ', 58, 6])).flags).toEqual(['check_text']);
    expect(word(runs(['خواهم', 50, 24], ['می', 74, 12])).flags).toEqual(['check_text']);
    expect(word(runs(['جزيال', 50, 24])).flags).toEqual(['check_text']);
    expect(word(runs(['⻝', 50, 10])).flags).toEqual(['check_text']);
    expect(word(runs(['िक', 50, 10])).flags).toEqual(['check_text']);
  });

  it('keeps invisible separators where they spell a word, and Thai am whole', () => {
    expect(word(runs(['می\u200cخواهم', 50, 40]))).toMatchObject({ term: 'می\u200cخواهم', flags: [] });
    expect(word(runs(['Auf\u200clage', 50, 40])).term).toBe('Auflage');
    expect(word(runs(['\u0e19\u0e4d\u0e49\u0e32', 50, 14])).term).toBe('\u0e19\u0e49\u0e33');
  });
});
