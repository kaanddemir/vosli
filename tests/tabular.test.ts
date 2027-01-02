import { describe, expect, it } from 'vitest';
import { headerRoles, readHeader } from '../src/core/headers';
import { assignRole, columnRolesFor, countEntries, decodeBytes, detectDelimiter, guessColumns, mappingIsComplete, parseDelimited, parseImportText, rowsFromLines, rowsFromTable, splitLine } from '../src/core/tabular';

describe('decoding files', () => {
  const text = 'Fuß;ıspanak;çiçek;Größe';
  it('reads UTF-8, with or without a byte order mark', () => {
    expect(decodeBytes(new TextEncoder().encode(text))).toBe(text);
    expect(parseDelimited(decodeBytes(new TextEncoder().encode(`﻿${text}`)), ';')[0]![0]).toBe('Fuß');
  });

  it('reads UTF-16 from Excel', () => {
    const units = [0xfeff, ...Array.from(text, (char) => char.charCodeAt(0))];
    expect(decodeBytes(new Uint8Array(new Uint16Array(units).buffer))).toContain('ıspanak');
  });

  it('falls back to the Turkish Windows code page instead of showing junk', () => {
    expect(decodeBytes(new Uint8Array([0x46, 0x75, 0xdf, 0x3b, 0xfd, 0xfe]))).toBe('Fuß;ış');
  });
});

describe('delimited text', () => {
  it('reads quoted delimiters, doubled quotes and line breaks in quotes', () => {
    expect(parseDelimited('"Apfel, der","elma, ""kırmızı"""\n"a\nb",c', ',')).toEqual([
      ['Apfel, der', 'elma, "kırmızı"'],
      ['a\nb', 'c'],
    ]);
  });

  it('handles every line ending and ignores blank lines', () => {
    expect(parseDelimited('a;b\r\nc;d\re;f\n\n;\n', ';')).toEqual([['a', 'b'], ['c', 'd'], ['e', 'f']]);
  });

  it('keeps an empty cell in its column', () => {
    expect(parseDelimited('Apfel;;elma', ';')).toEqual([['Apfel', '', 'elma']]);
  });

  it('detects the common delimiters', () => {
    expect(detectDelimiter('a,b\nc,d')).toBe(',');
    expect(detectDelimiter('a;b\nc;d')).toBe(';');
    expect(detectDelimiter('a\tb\nc\td')).toBe('\t');
    expect(detectDelimiter('a|b\nc|d')).toBe('|');
    expect(detectDelimiter('just\nwords')).toBeNull();
  });

  it('prefers a semicolon when commas sit inside meanings', () => {
    expect(detectDelimiter('Apfel;elma, alma\nBirne;armut, ayva')).toBe(';');
  });
});

describe('column mapping', () => {
  it('recognizes headers, in Turkish without its special letters too', () => {
    const { mapping, confident } = guessColumns([['Türkçe', 'Artikel', 'Almanca', 'Çoğul', 'Not'], ['elma', 'der', 'Apfel', 'Äpfel', '']], 'de');
    expect(confident).toBe(true);
    expect(mapping).toEqual({ hasHeader: true, roles: ['meaning', 'article', 'term', 'plural', 'ignore'] });
  });

  it('assumes German then Turkish for two unnamed columns', () => {
    expect(guessColumns([['Apfel', 'elma']], 'de')).toEqual({ mapping: { hasHeader: false, roles: ['term', 'meaning'] }, confident: true });
  });

  it('finds an unnamed article column by its contents', () => {
    expect(guessColumns([['der', 'Apfel', 'elma'], ['', 'essen', 'yemek']], 'de')).toEqual({ mapping: { hasHeader: false, roles: ['article', 'term', 'meaning'] }, confident: true });
  });

  it('takes English or İngilizce as the word column of an English file, and nothing German', () => {
    expect(guessColumns([['English', 'Türkçe'], ['apple', 'elma']], 'en').mapping).toEqual({ hasHeader: true, roles: ['term', 'meaning'] });
    expect(guessColumns([['İngilizce', 'Anlam'], ['apple', 'elma']], 'en').mapping).toEqual({ hasHeader: true, roles: ['term', 'meaning'] });
    expect(guessColumns([['INGILIZCE', 'Meaning'], ['apple', 'elma']], 'en').mapping).toEqual({ hasHeader: true, roles: ['term', 'meaning'] });
    expect(guessColumns([['Word', 'Meaning'], ['apple', 'elma']], 'en').mapping.roles).toEqual(['term', 'meaning']);
    // Articles and plurals are German: an English file's such columns are not used, and no column is read as articles.
    expect(guessColumns([['English', 'Article', 'Türkçe', 'Plural'], ['apple', 'the', 'elma', 'apples']], 'en').mapping.roles).toEqual(['term', 'ignore', 'meaning', 'ignore']);
    expect(guessColumns([['der', 'Apfel', 'elma'], ['', 'essen', 'yemek']], 'en').mapping.roles).not.toContain('article');
    expect(columnRolesFor('en')).toEqual(['term', 'meaning', 'ignore']);
    expect(columnRolesFor('de')).toEqual(['term', 'article', 'meaning', 'plural', 'ignore']);
  });

  it('keeps a German file as it was: English is not its word column, and German headers still are', () => {
    expect(guessColumns([['Almanca', 'English', 'Türkçe'], ['Apfel', 'apple', 'elma']], 'de').mapping.roles).toEqual(['term', 'ignore', 'meaning']);
    expect(guessColumns([['English', 'Deutsch', 'Türkçe'], ['apple', 'Apfel', 'elma']], 'de').mapping.roles).toEqual(['ignore', 'term', 'meaning']);
    expect(guessColumns([['Deutsch', 'Englisch', 'Türkçe'], ['Apfel', 'apple', 'elma']], 'en').mapping).toEqual({ hasHeader: true, roles: ['ignore', 'term', 'meaning'] });
  });

  it('asks a person when the columns cannot be told apart', () => {
    const { confident, mapping } = guessColumns([['a', 'b', 'c', 'd']], 'de');
    expect(confident).toBe(false);
    expect(mapping.roles).toEqual(['term', 'meaning', 'ignore', 'ignore']);
  });

  it('gives each role one column and tells when mapping is complete', () => {
    const start = { hasHeader: false, roles: ['term', 'meaning', 'ignore'] as const };
    const next = assignRole({ ...start, roles: [...start.roles] }, 2, 'term');
    expect(next.roles).toEqual(['ignore', 'meaning', 'term']);
    expect(mappingIsComplete(next)).toBe(true);
    expect(mappingIsComplete(assignRole(next, 1, 'ignore'))).toBe(false);
  });

  it('builds rows, splitting an article only when no article column has one', () => {
    const roles = ['article', 'term', 'meaning', 'plural'] as const;
    const rows = rowsFromTable([['Artikel', 'Almanca', 'Türkçe', 'Çoğul'], ['', 'der Apfel', 'elma', 'Äpfel'], ['die', 'Birne', 'armut', ''], ['den', 'Fehler', 'hata', ''], ['', 'essen', '', '']], { hasHeader: true, roles: [...roles] }, 'de');
    expect(rows).toEqual([
      { rowIndex: 1, term: 'Apfel', article: 'der', meaning: 'elma', plural: 'Äpfel' },
      { rowIndex: 2, term: 'Birne', article: 'die', meaning: 'armut', plural: '' },
      { rowIndex: 3, term: 'Fehler', article: 'den', meaning: 'hata', plural: '' },
      { rowIndex: 4, term: 'essen', article: '', meaning: '', plural: '' },
    ]);
  });
});

describe('pasted lines', () => {
  it('understands the usual separators', () => {
    for (const line of ['der Apfel - elma', 'der Apfel – elma', 'der Apfel — elma', 'der Apfel = elma', 'der Apfel=elma', 'der Apfel\telma', 'der Apfel; elma', 'der Apfel: elma', 'der Apfel, elma']) {
      expect(splitLine(line, 'de'), line).toEqual({ term: 'der Apfel', meaning: 'elma' });
    }
  });

  it('does not split on a hyphen inside a word', () => {
    expect(splitLine('die E-Mail - e-posta', 'de')).toEqual({ term: 'die E-Mail', meaning: 'e-posta' });
    expect(splitLine('E-Mail', 'de')).toEqual({ term: 'E-Mail', meaning: '' });
  });

  it('keeps commas in the meaning when a stronger separator exists', () => {
    expect(splitLine('der Apfel - elma, alma', 'de')).toEqual({ term: 'der Apfel', meaning: 'elma, alma' });
  });

  it('reads the article-after form', () => {
    expect(splitLine('Apfel, der, elma', 'de')).toEqual({ term: 'Apfel, der', meaning: 'elma' });
  });

  it('keeps a line with no meaning, and skips blank lines', () => {
    const rows = rowsFromLines('der Apfel - elma\n\n   \nessen\r\nGröße - boy, büyüklük', 'de');
    expect(rows).toEqual([
      { rowIndex: 0, term: 'Apfel', article: 'der', meaning: 'elma', plural: '' },
      { rowIndex: 3, term: 'essen', article: '', meaning: '', plural: '' },
      { rowIndex: 4, term: 'Größe', article: '', meaning: 'boy, büyüklük', plural: '' },
    ]);
  });
});

describe('choosing how to read the input', () => {
  it('reads pasted text as lines, even when every line has a comma', () => {
    const parsed = parseImportText('der Apfel - elma, alma\ndie Birne - armut, ayva', 'paste', 'de');
    expect(parsed.kind).toBe('lines');
  });

  it('reads a pasted spreadsheet selection as a table', () => {
    expect(parseImportText('Apfel\telma\nBirne\tarmut', 'paste', 'de').kind).toBe('table');
  });

  it('reads a file as a table when a delimiter fits, and as lines when none does', () => {
    expect(parseImportText('Almanca,Türkçe\nApfel,elma', 'file', 'de')).toMatchObject({ kind: 'table', confident: true, mapping: { hasHeader: true } });
    expect(parseImportText('Apfel - elma\nBirne - armut', 'file', 'de').kind).toBe('lines');
  });

  it('reads a file for the workspace it goes into', () => {
    expect(parseImportText('English,Türkçe\napple,elma', 'file', 'en')).toMatchObject({ kind: 'table', confident: true, mapping: { hasHeader: true, roles: ['term', 'meaning'] } });
    // A header naming other languages is still a header, so it never becomes a word.
    expect(parseImportText('English,Türkçe\napple,elma', 'file', 'de')).toMatchObject({ kind: 'table', mapping: { hasHeader: true, roles: ['term', 'meaning'] } });
  });
});

describe('table headers', () => {
  it('give each column its role by what the workspace learns, in a table and in a PDF alike', () => {
    const roles = (language: 'de' | 'en' | 'other', ...cells: string[]) => headerRoles(cells, language);
    expect(roles('de', 'ALMANCA', 'Artikel', 'Türkçe:', 'Çoğul')).toEqual(['term', 'article', 'meaning', 'plural']);
    expect(roles('de', 'Türkisch', 'Deutsch')).toEqual(['meaning', 'term']);
    expect(roles('de', 'English', 'Deutsch', 'Türkisch')).toEqual([null, 'term', 'meaning']);
    expect(roles('en', 'Deutsch', 'English')).toEqual(['meaning', 'term']);
    expect(roles('en', 'Türkçe', 'Almanca')).toEqual(['meaning', 'term']);
    expect(roles('other', 'Türkçe', 'İngilizce')).toEqual(['term', 'meaning']);
    expect(roles('other', 'Word', 'Translation', 'Notes')).toEqual(['term', 'meaning', null]);
    expect(roles('en', 'Türkçe', 'Kelime')).toEqual(['meaning', 'term']);
    expect(roles('de', 'Deutsch', 'Türkisch', 'Deutsch', 'Türkisch')).toEqual(['term', 'meaning', 'term', 'meaning']);
    expect(roles('de', 'Apfel', 'elma')).toEqual([null, null]);
  });
});

describe('headers in many words', () => {
  it('reads plurals, longer headers and language names in any interface language', () => {
    expect(headerRoles(['Vokabel', 'Übersetzung'], 'de')).toEqual(['term', 'meaning']);
    expect(headerRoles(['Kelimeler', 'Anlamları'], 'other')).toEqual(['term', 'meaning']);
    expect(headerRoles(['Deutsches Wort', 'Bedeutung (Türkisch)'], 'de')).toEqual(['term', 'meaning']);
    expect(headerRoles(['Kelime Anlamı', 'Kelime'], 'de')).toEqual(['meaning', 'term']);
    expect(headerRoles(['한국어', 'Meaning'], 'other')).toEqual(['term', 'meaning']);
    expect(headerRoles(['हिन्दी', 'Türkçe'], 'other')).toEqual(['term', 'meaning']);
  });

  it('does not take a column beside the words for the words', () => {
    expect(headerRoles(['Nr.', 'Wort', 'Wortart', 'Bedeutung', 'Example sentence'], 'de')).toEqual([null, 'term', null, 'meaning', null]);
  });

  it('takes the one language without a workspace of its own as learned, and asks when there are two or none', () => {
    expect(readHeader(['English', 'Spanish'], 'other')).toEqual({ roles: ['meaning', 'term'], unclear: false });
    expect(readHeader(['Türkçe', 'Fransızca'], 'other').unclear).toBe(true);
    expect(readHeader(['Español', 'Türkçe'], 'other').unclear).toBe(true);
    expect(readHeader(['Türkçe', 'Almanca'], 'de').unclear).toBe(false);
  });

  it('asks before using an unclear header, without importing it as a word', () => {
    expect(parseImportText('Türkçe;Fransızca\nelma;pomme', 'file', 'other')).toMatchObject({ kind: 'table', confident: false, mapping: { hasHeader: true } });
  });

  it('asks before leaving out a column it cannot name', () => {
    const rows = (third: string) => [['Deutsch', 'Türkçe', third], ['Haus', 'ev', 'konut']];
    expect(guessColumns(rows(''), 'de').confident).toBe(false);
    expect(guessColumns(rows('Synonym'), 'de').confident).toBe(false);
    expect(guessColumns(rows('Beispiel'), 'de').confident).toBe(true);
  });
});

describe('nothing is lost or swallowed', () => {
  const rowsOf = (text: string) => {
    const parsed = parseImportText(text, 'file', 'de');
    return parsed.kind === 'lines' ? parsed.rows : rowsFromTable(parsed.table, parsed.mapping, 'de');
  };

  it('keeps every meaning of a row whose commas were not quoted, and marks it', () => {
    const rows = rowsOf('Deutsch,Türkçe\nApfel,elma\nHaus,ev,konut\nBaum,ağaç');
    expect(rows.map((row) => row.meaning)).toEqual(['elma', 'ev, konut', 'ağaç']);
    expect(rows.map((row) => row.flags)).toEqual([undefined, ['merged_cells'], undefined]);
  });

  it('does the same without a header', () => {
    expect(rowsOf('Apfel,elma\nHaus,ev,konut\nBaum,ağaç\nHund,köpek\nTisch,masa')[1]).toMatchObject({ term: 'Haus', meaning: 'ev, konut', flags: ['merged_cells'] });
  });

  it('reads on after a quotation mark that is never closed', () => {
    expect(parseDelimited('"Zoll;gümrük\nBaum;ağaç', ';')).toEqual([['Zoll', 'gümrük'], ['Baum', 'ağaç']]);
    expect(parseDelimited('"Zoll;gümrük\n"Baum";ağaç', ';')).toHaveLength(2);
  });

  it('keeps quotation marks that belong to the text', () => {
    expect(parseDelimited('"Ja" sagen;evet demek', ';')).toEqual([['"Ja" sagen', 'evet demek']]);
  });

  it('follows the delimiter Excel declares, and does not import the line', () => {
    expect(rowsOf('sep=;\r\nWort;Bedeutung\r\nHaus;ev, konut')).toEqual([{ rowIndex: 1, term: 'Haus', article: '', meaning: 'ev, konut', plural: '' }]);
    expect(rowsOf('"sep=|"\nHaus|ev')).toHaveLength(1);
  });

  it('leaves a dash that stands for nothing out of a plural and a meaning', () => {
    expect(rowsOf('Wort;Plural;Bedeutung\nMilch;–;süt\nHaus;-;—')).toMatchObject([{ plural: '', meaning: 'süt' }, { plural: '', meaning: '' }]);
  });

  it('does not count the header as an entry', () => {
    const table = [['Wort', 'Bedeutung'], ['Haus', 'ev']];
    expect(countEntries(table, guessColumns(table, 'de').mapping)).toBe(1);
    expect(countEntries(table.slice(1), guessColumns(table.slice(1), 'de').mapping)).toBe(1);
  });

  it('takes an article off a word only where the language has them', () => {
    expect(rowsFromLines('Die Hard - Zor Ölüm', 'en')).toMatchObject([{ term: 'Die Hard', article: '' }]);
    expect(rowsFromLines('die Birne - armut', 'de')).toMatchObject([{ term: 'Birne', article: 'die' }]);
  });
});

describe('list marks', () => {
  const terms = (...lines: string[]) => rowsFromLines(lines.map((line) => `${line} = x`).join('\n'), 'de').map((row) => [row.article, row.term].filter(Boolean).join(' '));

  it('removes bullets, and numbers that count up', () => {
    expect(terms('1. der Apfel', '2. die Birne', '3) das Haus')).toEqual(['der Apfel', 'die Birne', 'das Haus']);
    expect(terms('• der Apfel', '• laufen')).toEqual(['der Apfel', 'laufen']);
    expect(terms('- laufen', '- essen')).toEqual(['laufen', 'essen']);
  });

  it('keeps numbers and dashes that belong to the words', () => {
    expect(terms('1. Mai', '2. Mai')).toEqual(['1. Mai', '2. Mai']);
    expect(terms('1. Klasse', 'laufen')).toEqual(['1. Klasse', 'laufen']);
    expect(terms('3. Oktober', '1. Klasse')).toEqual(['3. Oktober', '1. Klasse']);
    expect(terms('100 Meter', '200 Meter')).toEqual(['100 Meter', '200 Meter']);
    expect(terms('-lich', '-keit')).toEqual(['-lich', '-keit']);
  });
});
