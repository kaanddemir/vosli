#!/usr/bin/env node
/**
 * Checks the dictionary's pronunciation recordings against Wikimedia Commons and records the result
 * in scripts/data/commons-audio-de.tsv, which build-german-dictionary.mjs reads offline. Nothing else runs this:
 * not the app build, not the dev server, not CI.
 *
 *   npm run audio:sync -- <raw.jsonl.gz> [--language en --wiktionary <english.jsonl.gz> [--listing <file>]] [--minutes N] [--refresh] [--recheck-refused] [--contact <url or email>] [--recover-stale-lock]
 *
 * --language en checks the English recordings instead (scripts/english-audio.mjs), into their own cache,
 * scripts/data/commons-audio-en.tsv, and also reads each file's categories: Commons must file it as American
 * or British English pronunciation. build-english-audio.mjs reads that cache offline. It also needs English
 * Wiktionary, the English entries as Kaikki offers them (https://kaikki.org/dictionary/English/), and lists Commons'
 * own American, British and Lingua Libre categories, for recordings neither Wiktionary links to (about 25 minutes). Words
 * in the app's list whose recording is confirmed are left alone, except with --refresh.
 * --listing keeps what those categories list in a file outside the project, page by page, so a run that
 * was cut short goes on from there.
 * Only recordings not checked yet are asked about, most used words first, 50 to a request, one request
 * at a time. Commons throttles anything faster: a full first run takes hours, later runs minutes.
 * Stopping (Ctrl+C, --minutes running out, or an error) keeps everything checked so far; run it again to go on.
 * --recheck-refused asks again about recordings no category vouched for, after the rules for reading categories changed.
 * --refresh asks again about every recording the dictionary would use, for renamed or deleted files.
 * Only one run at a time: a second one stops at once (see commons-sync.mjs for the lock).
 */
import { createReadStream, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { commonsApi, listCategory, LockError, syncCommons } from './commons-sync.mjs';
import { audioEntry, clean, commonsCachePath, FORM_TITLES, isClean, parseCache, POS } from './dictionary-audio.mjs';
import { appWords, chooseFromSources, COMMONS_CATEGORIES, englishCategory, keptChoices, readEnglishSources } from './english-audio.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const source = args.find((arg, index) => !arg.startsWith('--') && !['--minutes', '--contact', '--language', '--wiktionary', '--listing'].includes(args[index - 1]));
if (!source) throw new Error('Usage: sync-commons-audio.mjs <raw.jsonl.gz> [--language en --wiktionary <english.jsonl.gz> [--listing <file>]] [--minutes N] [--refresh] [--recheck-refused] [--contact <url or email>] [--recover-stale-lock]');
const language = option('--language') ?? 'de';
if (language !== 'de' && language !== 'en') throw new Error(`No recordings for --language ${language}: de or en.`);
const english = language === 'en';
const minutes = Number(option('--minutes') ?? Infinity);
const contact = option('--contact');
const wiktionary = option('--wiktionary');
const listing = option('--listing');
if (english && !wiktionary) throw new Error('--language en needs --wiktionary <english.jsonl.gz>, the English entries of English Wiktionary from Kaikki.');
// Wikimedia asks automated clients to say who they are.
const userAgent = `VosliDictionaryBuild/1.0 (pronunciation metadata check${contact ? `; ${contact}` : ''})`;

/** The same records build-german-dictionary.mjs takes recordings from. */
async function readRecordings() {
  const recordings = new Map();
  const weight = new Map();
  const lines = createInterface({ input: createReadStream(source).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes('"lang_code": "de"')) continue;
    const record = JSON.parse(line);
    if (record.lang_code !== 'de') continue;
    const word = clean(record.word);
    if (!isClean(word) || FORM_TITLES.has(record.pos_title) || !POS[record.pos]) continue;
    weight.set(word, (weight.get(word) ?? 0) + (record.translations ?? []).length);
    const audio = audioEntry(record);
    if (audio) (recordings.get(word) ?? recordings.set(word, []).get(word)).push(audio);
  }
  return { recordings, weight };
}

/** English recordings from both Wiktionaries and Commons' own categories. */
async function readEnglish() {
  const api = commonsApi({ userAgent });
  let titles = [];
  const listed = listing && existsSync(listing) ? JSON.parse(readFileSync(listing, 'utf8')) : {};
  const onPage = (category) => (state) => {
    if (!listing) return;
    writeFileSync(`${listing}.tmp`, JSON.stringify({ ...listed, [category]: state }));
    renameSync(`${listing}.tmp`, listing);
  };
  for (const category of COMMONS_CATEGORIES) {
    const found = await listCategory(api, category, { from: listed[category], onPage: onPage(category) });
    listed[category] = { titles: found, next: null };
    console.log(`${found.length} files in ${category}`);
    titles = titles.concat(found);
  }
  const { sources, weight } = await readEnglishSources({ german: source, english: wiktionary, titles, words: appWords() });
  const list = new URL('../public/pronunciation/en/recordings.txt', import.meta.url);
  const cache = commonsCachePath('en');
  if (!args.includes('--refresh') && existsSync(list) && existsSync(cache)) {
    for (const word of keptChoices(readFileSync(list, 'utf8'), parseCache(readFileSync(cache, 'utf8'))).keys()) sources.delete(word);
  }
  return { recordings: sources, weight };
}

// Ctrl+C or a polite kill finishes the request under way, saves, releases the lock and exits.
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log('Stopping after this request…');
  });
}

try {
  const result = await syncCommons({
    cachePath: commonsCachePath(english ? 'en' : 'de'),
    recordings: english ? readEnglish : readRecordings,
    ...(english ? { categorize: englishCategory, choose: chooseFromSources, recheck: (found) => args.includes('--recheck-refused') && (found.kind === 'none' || found.kind === 'other') } : {}),
    refresh: args.includes('--refresh'),
    recoverStale: args.includes('--recover-stale-lock'),
    deadline: Date.now() + minutes * 60_000,
    shouldStop: () => stopping,
    userAgent,
  });
  console.log(JSON.stringify(result));
  if (result.stillToCheck) console.log('Not finished. Run the same command again to continue; finished checks are kept.');
} catch (error) {
  if (error instanceof LockError) console.error(error.message);
  else console.error(`Commons sync failed: ${error.message}. Everything checked before the failure was saved; run the same command again to continue.`);
  process.exitCode = 1;
}
