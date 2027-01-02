import { SortedLines } from '../../sortedLines';
import type { GermanArticle } from './articles';

/**
 * The offline dictionary, read straight from its text files. Lines stay in one string and are found
 * by binary search, so even hundreds of thousands of entries create almost no objects in memory.
 *
 * lemmas.txt: word TAB tags. The first tag holds part-of-speech letters and may be empty.
 *   S noun, V verb, A adjective, D adverb, N name, P phrase, K abbreviation, Z number, O other words.
 *   g...   genders: m, f, n, with ? after one only rare or dated senses use
 *   pl     plural only          ps  the plural looks the same as the singular
 *   x      a spelling no longer valid          c  common enough to suggest
 *   ~word  an accepted variant spelling        tm=a|b  Turkish meanings of the masculine (or tf, tn) senses
 * forms.txt: inflected form TAB lemma|^lemma, where ^ marks a nominative plural
 */
export interface LemmaEntry {
  word: string;
  pos: string;
  genders: { article: GermanArticle; rare: boolean }[];
  pluralOnly: boolean;
  samePlural: boolean;
  old: boolean;
  common: boolean;
  variants: string[];
  turkish: Partial<Record<GermanArticle, string[]>>;
}

export interface Dictionary {
  lookup(word: string): LemmaEntry | null;
  formsOf(word: string): string[];
  /** The nouns this word is the nominative plural of: Bücher gives Buch, but Haus does not give Hau. */
  pluralOf(word: string): string[];
}

const ARTICLE_OF: Readonly<Record<string, GermanArticle>> = { m: 'der', f: 'die', n: 'das' };

function parseEntry(word: string, line: string): LemmaEntry {
  const entry: LemmaEntry = { word, pos: '', genders: [], pluralOnly: false, samePlural: false, old: false, common: false, variants: [], turkish: {} };
  const [pos, ...tags] = line.split(' ');
  entry.pos = pos ?? '';
  for (const tag of tags) {
    if (tag === 'pl') entry.pluralOnly = true;
    else if (tag === 'ps') entry.samePlural = true;
    else if (tag === 'x') entry.old = true;
    else if (tag === 'c') entry.common = true;
    else if (tag.startsWith('~')) entry.variants.push(tag.slice(1));
    else if (/^t[mfn]=/u.test(tag)) entry.turkish[ARTICLE_OF[tag[1]!]!] = tag.slice(3).split('|').map((text) => text.replaceAll('_', ' '));
    else if (tag.startsWith('g')) {
      for (const match of tag.slice(1).matchAll(/([mfn])(\?)?/gu)) entry.genders.push({ article: ARTICLE_OF[match[1]!]!, rare: match[2] === '?' });
    }
  }
  return entry;
}

export function createDictionary(lemmasText: string, formsText: string): Dictionary {
  const lemmas = new SortedLines(lemmasText);
  const forms = new SortedLines(formsText);
  return {
    lookup(word) {
      const line = lemmas.get(word);
      return line === null ? null : parseEntry(word, line);
    },
    formsOf(word) {
      return forms.get(word)?.split('|').map((link) => link.replace('^', '')) ?? [];
    },
    pluralOf(word) {
      return forms.get(word)?.split('|').filter((link) => link.startsWith('^')).map((link) => link.slice(1)) ?? [];
    },
  };
}
