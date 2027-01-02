/** Types for english-audio.mjs, so its tests are checked like the app. */
import type { AudioChoice, AudioEntry, Confirmed, SoundRecord } from './dictionary-audio.mjs';

export type EnglishVariety = 'us' | 'uk';
export interface EnglishEntry extends AudioEntry {
  /** What the editors and the title say about each file: us, uk, other or synthetic. */
  said: Map<string, Set<string>>;
}
export interface EnglishRecord extends SoundRecord {
  word: string;
}

/** A record of English Wiktionary, whose links and transcriptions carry labels and notes. */
export interface WiktionaryRecord {
  word: string;
  sounds?: { audio?: string; ipa?: string; tags?: string[]; raw_tags?: string[]; note?: string }[];
}

export function englishKey(word: string): string;
export function englishTitle(title: string): { word: string; variety: EnglishVariety | 'other' | null } | null;
export function saysWord(title: string, word: string): boolean;
export function englishAudioEntry(record: EnglishRecord): EnglishEntry | null;
export function englishCategory(categories: unknown): 'us' | 'uk' | 'en' | 'other' | 'none';
export function varietyOf(kind: string | undefined, editors: Set<string>): EnglishVariety | null;
export function chooseEnglishAudio(entries: EnglishEntry[], lookup: (name: string) => Confirmed | false | undefined): AudioChoice & { chosen: Map<string, Confirmed & { variety: EnglishVariety }> };
export function englishFileCode(word: string, title: string, variety: EnglishVariety): string;
export function englishAudioTag(word: string, choice: AudioChoice, ids: (found: Confirmed) => [number, number]): string | null;
export function wiktionaryAudioEntry(record: WiktionaryRecord): EnglishEntry | null;
export const ONE_MEANT: ReadonlySet<string>;
export function saidTwoWays(records: WiktionaryRecord[]): boolean;
export function meantEntries(records: WiktionaryRecord[]): EnglishEntry[];
export const COMMONS_CATEGORIES: readonly string[];
export function commonsEntries(titles: readonly string[], wanted: ReadonlyMap<string, string[]>, speakers?: ReadonlyMap<string, EnglishVariety>): Map<string, EnglishEntry>;
export function steadySpeakers(said: ReadonlyMap<string, ReadonlySet<string>>): Map<string, EnglishVariety>;
export function keptChoices(recordingsText: string, commons: ReadonlyMap<string, Confirmed | false>): Map<string, ReturnType<typeof chooseEnglishAudio>>;
export interface EnglishSources {
  german?: EnglishEntry[];
  wiktionary?: EnglishEntry[];
  commons?: EnglishEntry[];
  twoWays?: boolean;
}
export function chooseFromSources(sources: EnglishSources, lookup: (name: string) => Confirmed | false | undefined): ReturnType<typeof chooseEnglishAudio>;
export interface WantedWords {
  wanted: Map<string, string[]>;
  first: Set<string>;
}
export function wantedWords(dictionary: string, essentials: readonly string[]): WantedWords;
export function appWords(): WantedWords;
export function readEnglishSources(from: { german: string; english: string; titles: readonly string[]; words: WantedWords }): Promise<{ sources: Map<string, Required<EnglishSources>>; weight: Map<string, number> }>;
