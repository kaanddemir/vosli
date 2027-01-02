import { hasDictionary, type DictionaryLanguage, type LearningLanguage } from '../core/languages/capabilities';
import { UNCHECKED, type Validate } from '../core/issues';

const TIMEOUT_MS = 15_000;
const RETRY_MS = 1000;
const loading = new Map<DictionaryLanguage, Promise<Validate>>();
const texts = new Map<string, Promise<string>>();

async function readText(path: string): Promise<string> {
  const response = await fetch(new URL(path, document.baseURI), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.text();
}

/**
 * One copy of a data file the app ships, by its path, for everything that reads it: word checks and German
 * pronunciation share dictionary/de/lemmas.txt. A failed read is forgotten, so the next caller tries again.
 */
export function appText(path: string): Promise<string> {
  let text = texts.get(path);
  if (!text) {
    text = readText(path);
    texts.set(path, text);
    text.catch(() => texts.delete(path));
  }
  return text;
}

/**
 * How each learning language's words are checked: its own files, read by its own rules. Every way below works the same
 * for all of them, and a word only ever meets its own language's dictionary.
 */
const DICTIONARIES: Readonly<Record<DictionaryLanguage, () => Promise<Validate>>> = { de: loadGerman, en: loadEnglish };

async function loadGerman(): Promise<Validate> {
  const [lemmas, forms, { createDictionary }, { createGermanValidator }] = await Promise.all([appText('dictionary/de/lemmas.txt'), appText('dictionary/de/forms.txt'), import('../core/languages/de/dictionary'), import('../core/languages/de/validation')]);
  return createGermanValidator(createDictionary(lemmas, forms));
}

async function loadEnglish(): Promise<Validate> {
  const [words, { createEnglishDictionary }, { createEnglishValidator }] = await Promise.all([appText('dictionary/en/words.txt'), import('../core/languages/en/dictionary'), import('../core/languages/en/validation')]);
  return createEnglishValidator(createEnglishDictionary(words));
}

/**
 * Safari fails requests the moment a page starts reloading. Waiting before the second try means the
 * page is gone by then, so a reload never reads as a dictionary that cannot load. A passing failure
 * gets a second chance too. A timeout does not: it has already waited long enough.
 */
async function load(language: DictionaryLanguage): Promise<Validate> {
  try {
    return await DICTIONARIES[language]();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw error;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    return DICTIONARIES[language]();
  }
}

/** A workspace without a dictionary has nothing to find: every word is as good as checked, and no file is read. */
const checkNothing: Validate = () => UNCHECKED;

/** Loads on first need, code and data together, not at startup. Null means unavailable: entries then stay unchecked, and nothing else changes. */
export async function loadValidator(language: LearningLanguage): Promise<Validate | null> {
  if (!hasDictionary(language)) return checkNothing;
  let current = loading.get(language);
  if (!current) loading.set(language, (current = load(language)));
  try {
    return await current;
  } catch (error) {
    console.warn('Dictionary unavailable', error);
    if (loading.get(language) === current) loading.delete(language);
    return null;
  }
}

/** The dictionary if it is ready within this time. Otherwise words go unchecked, and it keeps loading for next time. */
export function validatorWithin(language: LearningLanguage, ms: number): Promise<Validate | null> {
  return Promise.race([loadValidator(language), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/** The same, told apart from a dictionary that could not load: undefined means it is still on its way. */
export function peekValidator(language: LearningLanguage, ms: number): Promise<Validate | null | undefined> {
  return Promise.race([loadValidator(language), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))]);
}
