import { identityKey, type Article } from '../identity';
import { startOf, STORED_TEXT_MAX } from '../limits';
import { MeaningSet, newMeanings } from '../meanings';
import type { PartOfSpeech } from '../vocabulary';
import { same } from './same';

/** What merging reads and writes of a word. Its language and id never change, and no language has rules of its own here. */
export interface MergeableWord {
  identityKey: string;
  term: string;
  article: Article | null;
  pos: PartOfSpeech;
  plural: string | null;
  meanings: string[];
  senseTag: string | null;
  favoritedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MergedWord<W> {
  word: W;
  /** Both sides had changed the same text and one had to give way. */
  gaveWay: boolean;
}

const TEXT = ['term', 'article', 'senseTag'] as const;
const textOf = (word: MergeableWord) => TEXT.map((field) => word[field]);

/** What either side added is added, what either removed goes. Null when nothing would be left. */
function mergeMeanings(base: readonly string[] | null, mine: readonly string[], theirs: readonly string[]): string[] | null {
  if (same(mine, theirs)) return [...theirs];
  if (base && same(mine, base)) return [...theirs];
  if (base && same(theirs, base)) return [...mine];
  const [before, here] = [new MeaningSet(base ?? []), new MeaningSet(mine)];
  const kept = theirs.filter((meaning) => here.has(meaning) || !before.has(meaning));
  const merged = [...kept, ...newMeanings(kept, mine.filter((meaning) => !before.has(meaning)))];
  return merged.length ? merged : null;
}

function mergeFavorite(base: MergeableWord | null, mine: number | null, theirs: number | null): number | null {
  if (mine === theirs || (base && mine === base.favoritedAt)) return theirs;
  if (base && theirs === base.favoritedAt) return mine;
  if (mine !== null && theirs !== null) return Math.max(mine, theirs);
  // A mark and a removal: what this device has not sent yet. Without a common past nothing counts as removed.
  return base ? mine : (mine ?? theirs);
}

/**
 * One word from two versions and the last one both agreed on, or null if they never did. What one side changed is
 * taken from it; where both changed the same text, the later edit stands, and the cloud's when neither is later.
 */
export function mergeWord<W extends MergeableWord>(base: W | null, mine: W, theirs: W): MergedWord<W> {
  const later = mine.updatedAt > theirs.updatedAt ? mine : theirs;
  let gaveWay = false;
  const sideOf = (read: (word: W) => unknown): W => {
    const [here, there] = [read(mine), read(theirs)];
    if (same(here, there)) return theirs;
    if (base && same(here, read(base))) return theirs;
    if (base && same(there, read(base))) return mine;
    gaveWay = true;
    return later;
  };
  // Together, so no word comes out that nobody wrote.
  const text = sideOf(textOf);
  // Without a common past, a plural only one side knows is an addition.
  const plural = !base && (mine.plural === null || theirs.plural === null) ? (mine.plural ?? theirs.plural) : sideOf((word) => word.plural).plural;
  const { term, article, senseTag, pos } = text;
  const word: W = {
    ...theirs,
    term,
    article,
    senseTag,
    pos,
    plural,
    identityKey: identityKey(term, article, senseTag),
    meanings: mergeMeanings(base?.meanings ?? null, mine.meanings, theirs.meanings) ?? [...later.meanings],
    favoritedAt: mergeFavorite(base, mine.favoritedAt, theirs.favoritedAt),
    createdAt: Math.min(mine.createdAt, theirs.createdAt),
    updatedAt: later.updatedAt,
  };
  return { word, gaveWay };
}

/** One identity added on two devices. The text is the cloud's, and everything either had stays. */
export function joinWord<W extends MergeableWord>(own: W, kept: W): W {
  const { word } = mergeWord(null, own, kept);
  return { ...word, term: kept.term, article: kept.article, senseTag: kept.senseTag, pos: kept.pos, identityKey: kept.identityKey, plural: kept.plural ?? own.plural };
}

/** Keeps a word beside another of the same identity, as when a learner says two are not one. `taken` knows the identities in use. */
export function toldApart<W extends MergeableWord>(word: W, taken: (identityKey: string) => boolean): W {
  const withTag = (senseTag: string): W => ({ ...word, senseTag, identityKey: identityKey(word.term, word.article, senseTag) });
  for (const meaning of word.meanings) if (!taken(withTag(meaning).identityKey)) return withTag(meaning);
  const start = startOf(word.meanings[0] ?? word.term, STORED_TEXT_MAX - 20);
  for (let n = 2; ; n++) if (!taken(withTag(`${start} (${n})`).identityKey)) return withTag(`${start} (${n})`);
}
