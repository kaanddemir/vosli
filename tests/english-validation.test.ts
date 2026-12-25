import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEnglishDictionary } from '../src/core/englishDictionary';
import { createEnglishValidator } from '../src/core/englishValidation';
import { dismissalKey, isDismissalKey, openIssues, variantsIn } from '../src/core/issues';
import { realEnglishDictionary } from './support/dictionary';

const WORDS = readFileSync('public/dictionary/en/words.txt', 'utf8');
const validate = createEnglishValidator(realEnglishDictionary());
const check = (text: string) => validate(text, '', '');
const codes = (text: string) => check(text).issues.map((item) => item.code);
const offers = (text: string) => check(text).issues.flatMap((item) => item.suggestions.map((offer) => offer.german));

describe('English validation', () => {
  it('knows words, their forms, names and phrases', () => {
    for (const text of ['apple', 'Apple', 'APPLE', 'Monday', 'ice cream', 'well-known', 'don’t', "don't", 'mother’s', 'café', 'cafe', 'naïve', 'Really?', 'OK', 'TV']) expect(check(text), text).toMatchObject({ status: 'verified', issues: [] });
    expect(check('children').note).toEqual({ kind: 'inflected', of: 'child' });
    expect(check('went').note).toEqual({ kind: 'inflected', of: 'go' });
    expect(check('left').note).toBeNull();
  });

  it('warns about a likely slip and offers the word', () => {
    for (const [typed, meant] of [['recieve', 'receive'], ['tommorrow', 'tomorrow'], ['definately', 'definitely'], ['adress', 'address'], ['beleive', 'believe'], ['freind', 'friend']] as const) {
      expect(codes(typed), typed).toEqual(['spelling']);
      expect(offers(typed)[0], typed).toBe(meant);
    }
  });

  it('warns about a name written small, and only then', () => {
    expect(check('monday').issues).toEqual([{ code: 'capitalization', suggestions: [{ german: 'Monday', article: null }] }]);
    expect(offers('germany')).toEqual(['Germany']);
    expect(offers('usa')).toEqual(['USA']);
    expect(codes('march')).toEqual([]);
    expect(codes('turkey')).toEqual([]);
  });

  it('stays quiet about what it cannot judge', () => {
    for (const text of ['Vosli', 'Trendyol', 'iphone', 'async', 'kubernetes', 'airfryer', 'xyz', 'qzx']) expect(check(text), text).toMatchObject({ status: 'not_found', issues: [] });
    for (const text of ['recieve a letter', 'covid19', '', '   ', 'be fed up with']) expect(check(text), text).toMatchObject({ status: 'unchecked', issues: [] });
  });

  it('never warns about American or British spelling, and knows the pair', () => {
    for (const [uk, us] of [['colour', 'color'], ['travelled', 'traveled'], ['centre', 'center'], ['organise', 'organize'], ['programme', 'program'], ['licence', 'license'], ['practise', 'practice'], ['grey', 'gray'], ['metre', 'meter'], ['favourite', 'favorite'], ['mum', 'mom']] as const) {
      for (const [from, to] of [[uk, us], [us, uk]] as const) {
        expect(check(from), from).toMatchObject({ status: 'verified', issues: [] });
        expect(variantsIn(check(from)), from).toContain(to);
      }
    }
    expect(variantsIn(check('Colour'))).toEqual(['Color']);
    expect(variantsIn(check('favourite colour'))).toContain('favorite color');
    expect(variantsIn(check('apple'))).toEqual([]);
  });

  it('does not take a different word for a spelling of this one', () => {
    // A storey is a story, but the story someone tells is never a storey.
    for (const [word, other] of [['story', 'storey'], ['check', 'cheque'], ['tire', 'tyre'], ['bark', 'barque'], ['prize', 'prise'], ['draft', 'draught'], ['curb', 'kerb'], ['got', 'gotten']] as const) expect(variantsIn(check(word)), word).not.toContain(other);
    expect(variantsIn(check('storey'))).toEqual(['story']);
    expect(variantsIn(check('cheque'))).toEqual(['check']);
  });

  it('rarely warns about real words: the words the app has recordings for', () => {
    const recorded = readFileSync('public/pronunciation/en/recordings.txt', 'utf8').trimEnd().split('\n').map((line) => line.split('\t')[0]!);
    const warned = recorded.filter((word) => codes(word).length > 0);
    expect(recorded.length).toBeGreaterThan(9000);
    expect(warned.length / recorded.length, warned.join(' ')).toBeLessThan(0.003);
  });
});

describe('accepted warnings', () => {
  it('belong to one language, and German keeps the keys it always had', () => {
    expect(dismissalKey('spelling', 'Apfel', '')).toBe('dict:spelling||Apfel');
    expect(dismissalKey('spelling', 'recieve', '', 'en')).toBe('dict:en:spelling||recieve');
    expect(isDismissalKey('dict:en:spelling||recieve')).toBe(true);
    const wrong = check('recieve');
    expect(openIssues(wrong, 'recieve', '', new Set([dismissalKey('spelling', 'recieve', '')]), 'en')).toHaveLength(1);
    expect(openIssues(wrong, 'recieve', '', new Set([dismissalKey('spelling', 'recieve', '', 'en')]), 'en')).toEqual([]);
  });
});

describe('the shipped English dictionary', () => {
  it('is sorted by code unit without repeats, and every link leads to a listed word', () => {
    const lines = WORDS.trimEnd().split('\n');
    expect(lines.length).toBeGreaterThan(250_000);
    const names = lines.map((line) => line.slice(0, line.indexOf('\t')));
    expect(names.findIndex((name, at) => at > 0 && names[at - 1]! >= name)).toBe(-1);
    const known = new Set(names);
    const broken = lines.filter((line) => {
      const [word, flags, base = '', variants = '', ...more] = line.split('\t');
      return !word || !['', 'c'].includes(flags!) || more.length > 0 || (base && !known.has(base)) || variants.split('|').filter(Boolean).some((variant) => variant === word || !known.has(variant));
    });
    expect(broken).toEqual([]);
  });

  it('never suggests a rude word', () => {
    expect(realEnglishDictionary().lookup('fuck')).toMatchObject({ common: false });
  });

  it('names its pinned version and carries every notice its license asks for', () => {
    const license = readFileSync('public/dictionary/en/LICENSE.txt', 'utf8');
    const pin = /ESDB_COMMIT = '([0-9a-f]{40})'/u.exec(readFileSync('scripts/build-english-dictionary.mjs', 'utf8'))![1]!;
    expect(license).toContain(pin);
    for (const notice of ['Copyright 2000-2026 by Kevin Atkinson', 'Permission to use, copy, modify, distribute, and sell any part', 'www.english-corpora.org', 'Alan Beale', 'WordNet 1.6 Copyright 1997 by Princeton University']) expect(license).toContain(notice);
  });

  it('reads short lines and missing words', () => {
    const dict = createEnglishDictionary('a\t\nb\tc\nc\t\ta\nd\tc\ta\tb|c\n');
    expect(dict.lookup('a')).toEqual({ word: 'a', common: false, base: null, variants: [] });
    expect(dict.lookup('d')).toEqual({ word: 'd', common: true, base: 'a', variants: ['b', 'c'] });
    expect(dict.lookup('e')).toBeNull();
  });
});

describe('loading a dictionary', () => {
  let asked: string[];
  let fail: boolean;
  beforeEach(() => {
    vi.resetModules();
    asked = [];
    fail = false;
    vi.stubGlobal('document', { baseURI: 'https://app.test/' });
    vi.stubGlobal('fetch', async (url: URL) => {
      asked.push(url.pathname);
      return fail ? new Response('', { status: 503 }) : new Response(readFileSync(`public${url.pathname}`, 'utf8'));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads only the open language’s files, once', async () => {
    const { loadValidator } = await import('../src/dictionary/loadDictionary');
    const [first, second] = await Promise.all([loadValidator('en'), loadValidator('en')]);
    expect(first).toBe(second);
    expect(asked).toEqual(['/dictionary/en/words.txt']);
    expect(first!('recieve', '', '').issues).toHaveLength(1);
    const german = await loadValidator('de');
    expect(asked.sort()).toEqual(['/dictionary/de/forms.txt', '/dictionary/de/lemmas.txt', '/dictionary/en/words.txt']);
    expect(german!('Haus', 'die', '').issues[0]!.code).toBe('article_wrong');
  });

  it('gives null when it cannot load, and tries again the next time', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { loadValidator } = await import('../src/dictionary/loadDictionary');
    fail = true;
    expect(await loadValidator('en')).toBeNull();
    fail = false;
    expect(await loadValidator('en')).not.toBeNull();
    warn.mockRestore();
  });
});
