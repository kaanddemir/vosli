export type Variety = 'us' | 'uk';

/** What the index of recordings does in each language's own way. */
export interface AudioRules {
  /** The recording's title from its code, or null for a code it cannot read. */
  file(lemma: string, code: string): { title: string; variety?: Variety } | null;
  /** The titles that name the word they say. */
  titles: readonly RegExp[];
  /** Text as it is compared with a title: what two spellings must share to count as the same. */
  heard(text: string): string;
  /** The spellings a saved word is looked up by, in order. */
  lookups(lemma: string): Iterable<string>;
  /** What marks the noun of an article in the index: der See and die See are said by different recordings. */
  genders: Readonly<Record<string, string>>;
}
