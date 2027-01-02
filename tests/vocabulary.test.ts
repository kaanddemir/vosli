import { describe, expect, it } from 'vitest';
import { foldForSearch } from '../src/core/fold';
import { searchWords } from '../src/core/search';
import { articleAfter, articleBefore, parseArticle } from '../src/core/articles';
import { GERMAN_ARTICLES, splitArticle } from '../src/core/languages/de/articles';
import { newMeanings, sameMeaning, splitMeanings } from '../src/core/meanings';
import { fieldsFor, posFor, validateFields } from '../src/core/vocabulary';

describe('articles', () => {
  it('splits an article from a noun, in either position and any case', () => {
    expect(splitArticle('der Apfel')).toEqual({ article: 'der', term: 'Apfel' });
    expect(splitArticle('Die Bank')).toEqual({ article: 'die', term: 'Bank' });
    expect(splitArticle('  das   Essen ')).toEqual({ article: 'das', term: 'Essen' });
    expect(splitArticle('Apfel, der')).toEqual({ article: 'der', term: 'Apfel' });
  });

  it('does not mistake a sentence or phrase for an article and noun', () => {
    expect(splitArticle('Das ist gut')).toEqual({ article: null, term: 'Das ist gut' });
    expect(splitArticle('die deutsche Sprache')).toEqual({ article: null, term: 'die deutsche Sprache' });
    expect(splitArticle('Das Auto ist neu')).toEqual({ article: null, term: 'Das Auto ist neu' });
    expect(splitArticle('essen')).toEqual({ article: null, term: 'essen' });
    expect(splitArticle('der')).toEqual({ article: null, term: 'der' });
  });

  it('reads an article cell, and tells an unknown one apart from none', () => {
    expect(parseArticle('DER', GERMAN_ARTICLES)).toBe('der');
    expect(parseArticle('', GERMAN_ARTICLES)).toBeNull();
    expect(parseArticle('-', GERMAN_ARTICLES)).toBeNull();
    expect(parseArticle('den', GERMAN_ARTICLES)).toBeUndefined();
  });

  it('reads the articles of whichever list it is given, and none from an empty one', () => {
    const french = ['le', 'la', 'les'];
    expect(articleBefore('La maison', french)).toEqual({ article: 'la', term: 'maison' });
    expect(articleAfter('chat noir, le', french)).toEqual({ article: 'le', term: 'chat noir' });
    expect(articleBefore('der Hund', french)).toBeNull();
    expect(articleBefore('der Hund', [])).toBeNull();
    expect(parseArticle('der', [])).toBeUndefined();
  });
});

describe('meanings', () => {
  it('splits on commas and semicolons, but not inside parentheses', () => {
    expect(splitMeanings('elma, armut; ayva', 'de')).toEqual(['elma', 'armut', 'ayva']);
    expect(splitMeanings('sabah (gün, vakit), yarın', 'de')).toEqual(['sabah (gün, vakit)', 'yarın']);
  });

  it('drops blanks and repeats', () => {
    expect(splitMeanings(' , elma,, Elma ,', 'de')).toEqual(['elma']);
    expect(splitMeanings('   ', 'de')).toEqual([]);
  });

  it('keeps Turkish dotted and dotless i apart', () => {
    expect(sameMeaning('kir', 'kır')).toBe(false);
    expect(sameMeaning('IŞIK', 'ışık')).toBe(true);
    expect(sameMeaning('İNCE', 'ince')).toBe(true);
  });

  it('treats composed and decomposed Unicode as the same text', () => {
    expect(sameMeaning('çiçek', 'çiçek')).toBe(true);
    expect(fieldsFor({ term: 'Müller', article: null, meanings: ['x'], plural: null }, null).term).toBe('Müller');
  });
});

describe('part of speech', () => {
  it('only an article proves a noun, and nothing else is guessed', () => {
    expect(posFor('Apfel', 'der')).toBe('noun');
    expect(posFor('essen', null)).toBe('other');
    expect(posFor('guten Tag', null)).toBe('phrase');
  });

  it('keeps a known part of speech and drops noun when the article goes', () => {
    expect(posFor('laufen', null, 'verb')).toBe('verb');
    expect(posFor('Apfel', null, 'noun')).toBe('other');
  });
});

describe('derived fields', () => {
  it('builds a stable identity that keeps case and article', () => {
    expect(fieldsFor({ term: ' Essen ', article: 'das', meanings: ['yemek'], plural: null }, null).identityKey).toBe('Essen|das');
    expect(fieldsFor({ term: 'essen', article: null, meanings: ['yemek yemek'], plural: null }, null).identityKey).toBe('essen|');
    expect(fieldsFor({ term: 'Bank', article: 'die', meanings: ['bank'], plural: null }, 'bank').identityKey).toBe('Bank|die|bank');
  });

});

describe('validation', () => {
  it('names each problem', () => {
    expect(validateFields('Apfel', 'der', 'elma', '', 'de')).toEqual([]);
    expect(validateFields(' ', '', 'elma', '', 'de')).toEqual(['term_missing']);
    expect(validateFields('Apfel', '', ' , ', '', 'de')).toEqual(['meaning_missing']);
    expect(validateFields('Apfel', 'den', 'elma', '', 'de')).toEqual(['article_invalid']);
    expect(validateFields('x'.repeat(301), '', 'elma', '', 'de')).toEqual(['too_long']);
  });
});

describe('search across languages', () => {
  const word = (term: string, meaning: string, article: string | null = null) => ({ term, article, plural: null, meanings: [meaning] });
  const words = [word('für', 'için'), word('Größe', 'boy', 'die'), word('Eis', 'dondurma', 'das'), word('Çay', 'çay')];
  const found = (query: string) => searchWords(words, query, 'de').map((w) => w.term);

  it('accepts ae, oe and ue for umlauts', () => {
    expect(found('fuer')).toEqual(['für']);
    expect(found('groesse')).toEqual(['Größe']);
    expect(found('fur')).toEqual(['für']);
  });

  it('matches regardless of case in both languages', () => {
    expect(found('GRÖSSE')).toEqual(['Größe']);
    expect(found('DONDURMA')).toEqual(['Eis']);
    expect(found('İÇİN')).toEqual(['für']);
    expect(found('ICIN')).toEqual(['für']);
  });

  it('matches decomposed input', () => {
    expect(foldForSearch('Größe')).toBe('grosse');
    expect(found('Größe')).toEqual(['Größe']);
  });
});

describe('sameMeaning', () => {
  it('sets capitals aside in any language, and keeps kir and kır apart', () => {
    expect(sameMeaning('Idea', 'idea')).toBe(true);
    expect(sameMeaning('Işık', 'ışık')).toBe(true);
    expect(sameMeaning('İş', 'iş')).toBe(true);
    expect(sameMeaning('kir', 'kır')).toBe(false);
  });

  it('takes a capital I for either I only where it starts a word', () => {
    expect(sameMeaning('Big Idea', 'big idea')).toBe(true);
    expect(sameMeaning('Ispanak', 'ıspanak')).toBe(true);
    // Whole words in capitals keep their meaning: an abbreviation is not the small word.
    for (const [a, b] of [['IT', 'it'], ['KIR', 'kir'], ['año', 'ano'], ['kur', 'kür']] as const) expect(sameMeaning(a, b), a).toBe(false);
  });

  it('is one rule for splitting, adding and merging, and keeps the first way of writing', () => {
    expect(splitMeanings('Idea, idea, fikir', 'en')).toEqual(['Idea', 'fikir']);
    expect(newMeanings(['idea'], ['Idea', 'IT', 'it', 'it'])).toEqual(['IT', 'it']);
  });
});
