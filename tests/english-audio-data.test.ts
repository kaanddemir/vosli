import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { wantedWords } from '../scripts/english-audio.mjs';
import { createAudioIndex, parseAudioTags, parseCredits, saysLemma } from '../src/audio/audioIndex';
import { AUDIO_FILES } from '../src/audio/files';
import { hasRecordings, LEARNING_LANGUAGES } from '../src/core/languages/capabilities';

/**
 * The English pronunciation list as shipped, built offline from the Commons check: every line must be one the app can
 * read, name an American or British English recording that says the word, and have its credits. German's list is
 * read the same way, so it is seen to be untouched by English.
 */
const publicFile = (path: string) => readFileSync(join(import.meta.dirname, '..', 'public', path), 'utf8');
const recordingsText = publicFile(AUDIO_FILES.en.recordings);
const credits = parseCredits(publicFile(AUDIO_FILES.en.credits));
const lines = recordingsText.split('\n').filter(Boolean);
// Commons titles vary in case: En-us-, En-US-, En-uk-, En-GB-.
const ENGLISH_TITLE = /^(En-(us|uk|gb)-|LL-Q1860 \(eng\)-)/iu;

describe('the English recordings list', () => {
  it('holds real recordings, sorted for lookup, one line per word', () => {
    expect(lines.length).toBeGreaterThan(50_000);
    const words = lines.map((line) => line.split('\t')[0]!);
    expect(new Set(words).size).toBe(words.length);
    // Sorted by UTF-16 code unit, which binary search needs.
    for (let i = 1; i < words.length; i++) expect(words[i - 1]! < words[i]!, words[i]).toBe(true);
  });

  it('names, for every word, an American or British English recording that says it, with its author and license', { timeout: 30_000 }, () => {
    const index = createAudioIndex(recordingsText, 'en');
    const varieties = { us: 0, uk: 0 };
    for (const line of lines) {
      const [word, tags] = line.split('\t') as [string, string];
      const parsed = parseAudioTags(word, tags, 'en');
      expect(parsed, word).not.toBeNull();
      const recording = parsed!.recordings.get('*')!;
      expect(recording.title, word).toMatch(ENGLISH_TITLE);
      expect(recording.title, word).not.toMatch(/^De-/u);
      expect(saysLemma(recording, word, 'en'), recording.title).toBe(true);
      expect(credits.author(recording.author), recording.title).not.toBe('');
      expect(credits.license(recording.license), recording.title).not.toBeNull();
      varieties[recording.variety!]++;
      // Found by its own word through the index the app uses.
      expect(index.sourceFor({ term: word, article: null, pos: 'other', language: 'en' })?.title, word).toBe(recording.title);
    }
    expect(varieties.us).toBeGreaterThan(0);
    expect(varieties.uk).toBeGreaterThan(0);
    expect(varieties.us + varieties.uk).toBe(lines.length);
  });

  it('covers nearly all of the Essentials, and is small enough for the app to keep offline', () => {
    const { first } = wantedWords('', ['enA1', 'enA2', 'enB1'].map((set) => readFileSync(join(import.meta.dirname, '..', 'src', 'data', 'starterSets', `${set}.ts`), 'utf8')));
    const words = new Set(lines.map((line) => line.split('\t')[0]!));
    expect(first.size).toBeGreaterThan(1400);
    expect([...first].filter((word) => words.has(word)).length / first.size).toBeGreaterThan(0.97);
    // vite.config.ts lets no larger file into the offline copy (maximumFileSizeToCacheInBytes).
    expect(Buffer.byteLength(recordingsText)).toBeLessThan(6 * 1024 * 1024);
  });

  it('stays silent for spellings said two ways instead of guessing', () => {
    const words = new Set(lines.map((line) => line.split('\t')[0]!));
    for (const word of ['lead', 'live', 'desert', 'record', 'produce', 'permit', 'increase', 'separate', 'reuse', 'upgrade']) expect(words.has(word), word).toBe(false);
  });

  it('plays common words in English, and never for a German word of the same spelling', () => {
    const index = createAudioIndex(recordingsText, 'en');
    const apple = index.sourceFor({ term: 'apple', article: null, pos: 'other', language: 'en' });
    expect(apple).toMatchObject({ language: 'en', key: `en:${apple!.title}` });
    expect(apple!.title).toMatch(ENGLISH_TITLE);
    expect(index.sourceFor({ term: 'also', article: null, pos: 'other', language: 'de' })).toBeNull();
  });
});

describe('the German recordings list, beside it', () => {
  const german = createAudioIndex(publicFile(AUDIO_FILES.de.recordings), 'de');

  it('still plays German words from German recordings only', () => {
    expect(german.sourceFor({ term: 'Apfel', article: 'der', pos: 'noun', language: 'de' })).toMatchObject({ title: 'De-Apfel.ogg', language: 'de', key: 'de:De-Apfel.ogg' });
    expect(german.sourceFor({ term: 'Apfel', article: 'der', pos: 'noun', language: 'en' })).toBeNull();
  });

  it('shares no recording with the English list', () => {
    const english = new Set(lines.map((line) => parseAudioTags(line.split('\t')[0]!, line.split('\t')[1]!, 'en')!.recordings.get('*')!.title));
    expect([...english].some((title) => title.startsWith('De-'))).toBe(false);
    expect(german.sourceFor({ term: 'Haus', article: 'das', pos: 'noun', language: 'de' })?.title).toMatch(/^De-/u);
  });
});

describe('the shipped language data, one folder per language', () => {
  it('has every file the app reads, with its license beside it', () => {
    for (const language of LEARNING_LANGUAGES.filter(hasRecordings)) {
      for (const path of Object.values(AUDIO_FILES[language])) expect(existsSync(join(import.meta.dirname, '..', 'public', path)), path).toBe(true);
      // Every credits file reads, and names authors and licenses.
      const credits = parseCredits(publicFile(AUDIO_FILES[language].credits));
      expect(credits.license(0), language).not.toBeNull();
      expect(existsSync(join(import.meta.dirname, '..', 'public', 'pronunciation', language, 'LICENSE.txt')), language).toBe(true);
    }
    expect(readdirSync(join(import.meta.dirname, '..', 'public', 'dictionary')).sort()).toEqual(['de', 'en']);
    expect(readdirSync(join(import.meta.dirname, '..', 'public', 'dictionary', 'en')).sort()).toEqual(['LICENSE.txt', 'words.txt']);
    expect(readdirSync(join(import.meta.dirname, '..', 'public', 'dictionary', 'de')).sort()).toEqual(['LICENSE.txt', 'forms.txt', 'lemmas.txt']);
    expect(readdirSync(join(import.meta.dirname, '..', 'public', 'pronunciation')).sort()).toEqual(['de', 'en']);
  });
});
