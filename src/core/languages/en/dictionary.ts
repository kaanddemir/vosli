import { SortedLines } from '../../sortedLines';

/**
 * The offline English dictionary, read like the German one: sorted lines found by binary search.
 *
 * words.txt: word TAB flags TAB base TAB variants. Empty fields at the end are left off.
 *   flags     c  common enough to suggest
 *   base      the word this is only a form of: children gives child. Empty for a word of its own.
 *   variants  American or British spellings that stand for this word, separated by |
 */
export interface EnglishEntry {
  word: string;
  common: boolean;
  base: string | null;
  variants: string[];
}

export interface EnglishDictionary {
  lookup(word: string): EnglishEntry | null;
}

export function createEnglishDictionary(wordsText: string): EnglishDictionary {
  const words = new SortedLines(wordsText);
  return {
    lookup(word) {
      const line = words.get(word);
      if (line === null) return null;
      const [flags = '', base = '', variants = ''] = line.split('\t');
      return { word, common: flags.includes('c'), base: base || null, variants: variants ? variants.split('|') : [] };
    },
  };
}
