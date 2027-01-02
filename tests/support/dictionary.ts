import { readFileSync } from 'node:fs';
import { createDictionary, type Dictionary } from '../../src/core/languages/de/dictionary';
import { createEnglishDictionary, type EnglishDictionary } from '../../src/core/languages/en/dictionary';

let shared: Dictionary | null = null;

/** The real dictionary files, the ones the app ships. */
export function realDictionary(): Dictionary {
  shared ??= createDictionary(readFileSync('public/dictionary/de/lemmas.txt', 'utf8'), readFileSync('public/dictionary/de/forms.txt', 'utf8'));
  return shared;
}

let english: EnglishDictionary | null = null;

/** The real English dictionary file. */
export function realEnglishDictionary(): EnglishDictionary {
  english ??= createEnglishDictionary(readFileSync('public/dictionary/en/words.txt', 'utf8'));
  return english;
}
