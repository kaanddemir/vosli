/**
 * English pronunciation recordings, shared by build-english-audio.mjs and sync-commons-audio.mjs --language en.
 *
 * Three sources say which recording belongs to a word, asked in this order; the first with a usable one decides:
 * 1. German Wiktionary's English entries, where the first recordings came from. Asked first, so a word keeps the one it has.
 * 2. English Wiktionary, the main source. Its editors name the accent of nearly every recording, and write down how
 *    each entry of a spelling is said, which tells the words apart that are said two ways.
 * 3. Wikimedia Commons' own categories of American, British and Lingua Libre pronunciation, for what neither links to.
 *    A Lingua Libre file there names no variety, so it is used only when its speaker's others are nearly all labelled
 *    with one by English Wiktionary's editors (steadySpeakers).
 *
 * None is trusted alone. Before a recording is used:
 * - Its title must say the entry's word, in the English naming Commons uses (En-us-word.ogg, En-uk-word.ogg,
 *   LL-Q1860 (eng)-Speaker-word.wav). A plural, a phrase such as "to go", or a file in another language's
 *   naming is left out, so a learner never hears another word or another language.
 * - Wikimedia Commons must file it as English pronunciation (its categories), and it must be American or
 *   British English. Commons' category names the variety where it has one ("U.S. English pronunciation",
 *   "British English pronunciation"); Lingua Libre files only say English, and so do numbers, countries and states,
 *   and then the editors' own label on the link decides. Any disagreement between the two, another variety
 *   (Australian, Canadian…), a weak or dated form, or a recording marked as synthesized leaves the file out.
 * - Commons must name its license and author, as for German.
 *
 * One recording per word, chosen the same way every build: American before British, then the editors' order.
 * A spelling said two ways (lead, the metal, and lead, to guide) gets no new recording: a learner's English word
 * does not say which one is meant. Neither do its forms (deserts, bows). ONE_MEANT names the few whose second word
 * hardly anyone means.
 *
 * New words must be in the app's English dictionary or Essentials. A word already in the shipped list keeps its
 * recording as long as Commons vouches for it (keptChoices), whatever else has become usable since.
 *
 * recordings.txt, one line per word, sorted by UTF-16 code unit:
 *   word TAB a=*:CODE[#AUTHOR.LICENSE]
 * CODE is u for En-us-<word>.ogg, b for En-uk-<word>.ogg, or u=<title> / b=<title> for any other title,
 * spaces as _. The letter is the variety: u American, b British. AUTHOR and LICENSE index credits.txt;
 * both 0 is left out.
 */
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { chooseAudio, clean, fileName, isClean } from './dictionary-audio.mjs';

const APOSTROPHE = /[’ʼ]/gu;
/** Words are looked up with a straight apostrophe, however they were typed. */
export const englishKey = (word) => clean(word).replace(APOSTROPHE, "'");

const FORMAT = /\.(ogg|oga|wav|flac|mp3)$/iu;
const VARIETY_PREFIX = { us: 'us', uk: 'uk', gb: 'uk' };

/**
 * What a title says about itself: the word it holds and the variety its name gives, or null for a title in
 * any other shape. En-au-go.ogg holds go, in another variety ('other'); a Lingua Libre file names none.
 */
export function englishTitle(title) {
  const name = fileName(title);
  if (!FORMAT.test(name)) return null;
  const bare = name.replace(FORMAT, '');
  const named = /^en-([a-z]{2})-(.+)$/iu.exec(bare);
  if (named) return { word: named[2].trim(), variety: VARIETY_PREFIX[named[1].toLowerCase()] ?? 'other' };
  const libre = /^LL-Q1860 \(eng\)-[^-]+-(.+)$/u.exec(bare);
  return libre ? { word: libre[1].trim(), variety: null } : null;
}

const fold = (text) => text.replace(APOSTROPHE, "'").toLocaleLowerCase('en');

/** The title says this word, case and apostrophe style aside. A number after it only tells takes apart, here and in the app, so a word that ends in one (K2) has no title. */
export function saysWord(title, word) {
  const said = englishTitle(title)?.word;
  if (!said) return false;
  const target = fold(word);
  return !/\d$/u.test(target) && fold(said.replace(/\s*\d+$/u, '')) === target;
}

const TAG_VARIETY = { US: 'us', British: 'uk' };
const OTHER_TAGS = new Set(['Australian', 'Canadian', 'New Zealand', 'Irish', 'Scottish', 'Indian', 'South African', 'Welsh']);

/** What the editors said about one link: us, uk, other, synthetic, or nothing at all. */
function editorsSay(sound) {
  const said = new Set();
  for (const tag of sound.tags ?? []) {
    if (TAG_VARIETY[tag]) said.add(TAG_VARIETY[tag]);
    else if (OTHER_TAGS.has(tag)) said.add('other');
  }
  for (const raw of sound.raw_tags ?? []) {
    if (/synth|künstlich|computer/iu.test(raw)) said.add('synthetic');
    else if (/amerik|^amer\b|^US\b|nordamerika/iu.test(raw)) said.add('us');
    else if (/brit|^UK\b|england/iu.test(raw)) said.add('uk');
    else if (/kanad|austral|neusee|schott|irisch|ind(ien|isch)|südafrika|walis/iu.test(raw)) said.add('other');
  }
  return said;
}

/** Recordings with a variety come first, American before British, then those whose variety Commons must give. */
const RANK = { us: 0, uk: 1, unknown: 2 };

/**
 * One English record's part in the choice, or null when none of its links can be used. Every spelling has
 * one key, *: a learner's English word carries no part of speech to tell entries apart, so entries said
 * differently make the word ambiguous instead.
 */
export function englishAudioEntry(record) {
  const word = englishKey(record.word);
  const files = [];
  const said = new Map();
  for (const sound of record.sounds ?? []) {
    if (!sound.audio) continue;
    const name = fileName(sound.audio);
    const title = englishTitle(name);
    if (!title || !saysWord(name, word)) continue;
    const indications = editorsSay(sound);
    if (title.variety) indications.add(title.variety);
    const known = said.get(name) ?? new Set();
    for (const item of indications) known.add(item);
    said.set(name, known);
    if (!files.includes(name)) files.push(name);
  }
  const usable = files.filter((name) => !said.get(name).has('other') && !said.get(name).has('synthetic'));
  if (!usable.length) return null;
  const rankOf = (name) => {
    const known = said.get(name);
    return known.has('us') && !known.has('uk') ? RANK.us : known.has('uk') && !known.has('us') ? RANK.uk : RANK.unknown;
  };
  const ordered = usable.map((name, index) => ({ name, index })).sort((a, b) => rankOf(a.name) - rankOf(b.name) || a.index - b.index).map((item) => item.name);
  const ipa = new Set((record.sounds ?? []).filter((sound) => sound.ipa && !sound.ipa.includes('…')).map((sound) => sound.ipa.replace(/[[\]/.\s]/gu, '')));
  return { keys: ['*'], ipa, files: ordered, said };
}

/**
 * The variety Commons gives a file, from its categories: us, uk, en (English, no variety named), other
 * (another variety, or more than one) or none (not filed as English pronunciation at all).
 */
export function englishCategory(categories) {
  const names = String(categories ?? '').split('|').map((name) => name.trim());
  const varieties = new Set();
  let english = false;
  for (const name of names) {
    if (/^(U\.S\.|US|American|California|Inland North) English pronunciation( of .+)?$/iu.test(name)) varieties.add('us');
    else if (/^(British|UK) English pronunciation( of .+)?$/iu.test(name)) varieties.add('uk');
    // Numbers, countries, states and the like have categories of their own, which name no variety.
    else if (/^English pronunciation( of .+)?$/iu.test(name) || /^Lingua Libre pronunciation-eng$/u.test(name)) english = true;
    else if (/^[\w. -]+ English pronunciation$/iu.test(name)) varieties.add('other');
  }
  if (varieties.size > 1) return 'other';
  if (varieties.size === 1) return [...varieties][0];
  return english ? 'en' : 'none';
}

/**
 * Picks one recording for an English word from its records. lookup(name) is the Commons cache, as for German,
 * with kind set from englishCategory. A confirmed file is used only when Commons and the editors agree that it
 * is American or British English; the found recording carries that variety.
 */
export function chooseEnglishAudio(entries, lookup) {
  const said = new Map();
  for (const entry of entries) {
    for (const [name, items] of entry.said) {
      const known = said.get(name) ?? new Set();
      for (const item of items) known.add(item);
      said.set(name, known);
    }
  }
  return chooseAudio(entries, (name) => {
    if (said.get(name)?.has('unfit')) return false;
    const found = lookup(name);
    if (!found) return found;
    // Commons may have moved the file: En-us-they're.ogg now redirects to En-us-there.ogg. The title that is played
    // must say the same word as the one linked, or it is another word's recording.
    if (found.title.replaceAll(' ', '_') !== name.replaceAll(' ', '_') && !saysWord(found.title, englishTitle(name)?.word.replace(/\s*\d+$/u, '') ?? '')) return false;
    const editors = said.get(name) ?? new Set();
    const variety = varietyOf(found.kind, editors);
    return variety ? { ...found, variety } : false;
  });
}

/** Commons first, the editors where Commons names no variety. Any disagreement means no recording. */
export function varietyOf(kind, editors) {
  if (editors.has('other') || editors.has('synthetic')) return null;
  if (kind === 'us' || kind === 'uk') return editors.has(kind === 'us' ? 'uk' : 'us') ? null : kind;
  if (kind !== 'en') return null;
  const us = editors.has('us');
  const uk = editors.has('uk');
  return us !== uk ? (us ? 'us' : 'uk') : null;
}

const STANDARD = { us: 'En-us-', uk: 'En-uk-' };
const LETTER = { us: 'u', uk: 'b' };

/** How a chosen title is written in the line, shortest for the usual En-us-<word>.ogg. */
export function englishFileCode(word, title, variety) {
  const name = title.replaceAll(' ', '_');
  return name === `${STANDARD[variety]}${word.replaceAll(' ', '_')}.ogg` ? LETTER[variety] : `${LETTER[variety]}=${name}`;
}

/** The recordings.txt tag for a word's choice, or null when it has none. ids(found) gives [author, license] indexes. */
export function englishAudioTag(word, choice, ids) {
  const found = choice.chosen.get('*');
  if (!found || choice.ambiguous) return null;
  const [author, license] = ids(found);
  return `a=*:${englishFileCode(word, found.title, found.variety)}${author || license ? `#${author}.${license}` : ''}`;
}

// ---------- English Wiktionary ----------

/** Labels its editors put on a recording or a transcription. A regional American or English label is still American or British English. */
const EN_US = /^(US|GA|GenAm|General[- ]American|American( English)?|North[- ]American|California|(Northern|Southern)-California|Califonia|Texas|Austin|Mid-Atlantic( US\))?|New-Jersey|New-England|New-York(-City)?|Boston|Pennsylvania|Philadelphia|(Midwestern|Northern|Southern)-US|Northeastern|North Carolina|South Carolina|Connecticut|Wisconsin|Milwaukee|Colorado|Maryland|Baltimore|Pacific Northwest|Inland North(ern)?|Mid(land|west) US|Midwest(ern)?|Rhode Island|Chicago|Minnesota|Minneapolis|Virginia|New Mexico|Oklahoma|Kansas|Idaho|Louisiana|Georgia)$/u;
const EN_UK = /^(UK|British|Received[- ]Pronunciation|England|Southern-England|Southern England\)?|London|Estuary-English|SSB(!SSB)?|Great Britain|Gloucestershire|Hampshire|Berkshire|Londres|Multicultural(-London-English| British English))$/u;
const EN_OTHER = /Austral|AuE|Queensland|Brisbane|Canad|CanE|Ontario|Vancouver|Quebec|British-Columbia|Mauricie|Zealand|Philippines|India|InE|Indic|Pradesh|Tamil|Pakistan|South-Asia|South-Africa|Afrikaans|Kenya|Nigeria|Zambia|Singapore|Ireland|Irish|Scot|Edinburgh|Wales|Welsh|Yorkshire|Cockney|Northern-England|Northwest England|Northumbria|Appalachia|Vernacular|Papua|Naoero|Switzerland|Brazil|Ashkenazi|non-?\s?native|second or foreign/iu;
/** Not how the word is said by itself today, or not the word itself. */
const UNFIT = /weak form|unstressed|archaic|obsolete|historical|dated|Early|Modern|Middle|dialectal|colloquial|informal|nonstandard|proscribed|misspk|uncommon|rare|less commonly|child|casual|raspy|laugh|admonition|tonal|onomatop|plural|past|synth|of "/iu;

const labelsOf = (sound) => [...(sound.tags ?? []), ...(sound.raw_tags ?? []), ...(sound.note ? sound.note.split(/,\s*/u) : [])];

/** What one link of English Wiktionary says about its recording: us, uk, other, and unfit for one that must not be used. */
function labelled(sound) {
  const said = new Set();
  for (const label of labelsOf(sound)) {
    if (EN_US.test(label)) said.add('us');
    else if (EN_UK.test(label)) said.add('uk');
    else if (EN_OTHER.test(label)) said.add('other');
    if (UNFIT.test(label)) said.add('unfit');
  }
  return said;
}

/**
 * One English Wiktionary record's part in the choice, or null when it links to no recording that says the word.
 * Links that must not be used stay in said, so that no other source brings them back.
 */
export function wiktionaryAudioEntry(record) {
  const word = englishKey(record.word);
  const said = new Map();
  for (const sound of record.sounds ?? []) {
    if (!sound.audio) continue;
    const name = fileName(sound.audio);
    const title = englishTitle(name);
    if (!title || !saysWord(name, word)) continue;
    const known = said.get(name) ?? new Set();
    for (const item of labelled(sound)) known.add(item);
    if (title.variety) known.add(title.variety);
    said.set(name, known);
  }
  if (!said.size) return null;
  const rankOf = (known) => (known.has('us') ? RANK.us : known.has('uk') ? RANK.uk : RANK.unknown);
  const files = [...said]
    .filter(([, known]) => !known.has('unfit') && !known.has('other') && !(known.has('us') && known.has('uk')))
    // Within a variety, files named for the word alone before Lingua Libre's: their titles take no room in the list.
    .map(([name, known], index) => ({ name, index, rank: rankOf(known), libre: name.startsWith('LL-') ? 1 : 0 }))
    .sort((a, b) => a.rank - b.rank || a.libre - b.libre || a.index - b.index)
    .map((item) => item.name);
  return { keys: ['*'], ipa: new Set(), files, said };
}

/** A transcription without what editors write differently for one sound, so that only another pronunciation is another text. */
function soundsLike(ipa) {
  const bare = ipa
    .normalize('NFD')
    .replace(/[\p{M}/[\]().ˌːˑ‿ʰʲʷ͜͡\s-]/gu, '')
    .replace(/[ɹɾʁ]/gu, 'r')
    .replace(/ɡ/gu, 'g')
    .replace(/ɫ/gu, 'l')
    .replace(/[ɝɚ]/gu, 'ər')
    .replace(/ɜ/gu, 'ə')
    .replace(/əʊ|ɵʊ|ɔʊ/gu, 'oʊ')
    .replace(/[ɒɑ]/gu, 'ɔ')
    .replace(/ɐ/gu, 'ʌ')
    .replace(/ɛ/gu, 'e')
    .replace(/ᵻ|ɨ/gu, 'ɪ')
    .replace(/ʉ|ɵ/gu, 'u')
    .replace(/w(?![aeiouæɔəɪʊʌ])/gu, 'ʊ')
    .replace(/j(?![aeiouæɔəɪʊʌ])/gu, 'ɪ')
    .replace(/(?<=[aeiouæɔəʌ])r(?![aeiouæɔəɪʊʌ])/gu, '');
  // One syllable cannot be stressed two ways, and is as often written without its mark.
  return (bare.match(/[aeiouæɔəɪʊʌ]+/gu) ?? []).length > 1 ? bare : bare.replaceAll('ˈ', '');
}

/** How one record says its word in American or British English, as its editors transcribe it. */
function pronunciations(record) {
  const said = new Set();
  // Under labels nobody knows: used when the record has nothing better, or a second pronunciation would go unseen.
  const unsure = new Set();
  for (const sound of record.sounds ?? []) {
    if (!sound.ipa || /…|\/-|-\/|\[-|-\]/u.test(sound.ipa)) continue;
    const labels = labelled(sound);
    if (labels.has('unfit') || (labels.has('other') && !labels.has('us') && !labels.has('uk'))) continue;
    const known = labels.has('us') || labels.has('uk') || labelsOf(sound).every((label) => label === 'strong form');
    for (const ipa of sound.ipa.split(/[/\]]\s+[/[]/u)) (known ? said : unsure).add(soundsLike(ipa));
  }
  said.delete('');
  unsure.delete('');
  return said.size ? said : unsure;
}

/** The part of speech a title adds to its word: En-us-record-noun.ogg, LL-Q1860 (eng)-Speaker-blessed (adj).wav. */
const SENSE_TITLE = /^(?:en-(?:us|uk|gb)-|LL-Q1860 \(eng\)-.+?-)(.+?)[- (]+(?:noun|verb|adjective|adj|adv)(?:-adj|-noun)?\d*\)?\.\w+$/iu;
/** A speaker's numbered recordings of one word: LL-Q1860 (eng)-Speaker-reuse2.wav. */
const NUMBERED_TITLE = /^LL-Q1860 \(eng\)-.+?-([^-]+?) ?\(?\d\)?\.\w+$/iu;

/**
 * Spellings whose second pronunciation belongs to a word hardly anyone means: do, the note of the scale; none, the
 * church hour; one who shows, for shower. Each was read one by one. They get a recording of the first entry's
 * word, never one its editors put on another. Everything else said two ways has none.
 */
export const ONE_MEANT = new Set(
  'do does done doing fine heavy outside windy none prove document experiment real longer corporate refer representation versus crown tower shower spread math pace slavery adequate certificate ion phases ah China Brazil'.split(' '),
);

/**
 * Whether a spelling is said two ways: two of its entries share no pronunciation, a recording is named for one part
 * of speech, or two entries link to different recordings that are told apart by number (reuse, reuse2).
 */
export function saidTwoWays(records) {
  const ways = records.map(pronunciations).filter((said) => said.size > 0);
  if (ways.some((a, i) => ways.slice(i + 1).some((b) => ![...a].some((ipa) => b.has(ipa))))) return true;
  const word = fold(englishKey(records[0]?.word));
  const names = records.map((record) => new Set((record.sounds ?? []).filter((sound) => sound.audio).map((sound) => fileName(sound.audio))));
  const says = (pattern, name) => fold(pattern.exec(name)?.[1] ?? '') === word;
  if (names.some((all) => [...all].some((name) => says(SENSE_TITLE, name)))) return true;
  const linked = names.filter((all) => all.size > 0);
  const numbered = linked.some((all) => [...all].some((name) => says(NUMBERED_TITLE, name)));
  return numbered && linked.some((all) => linked.some((other) => [...all].some((name) => !other.has(name))));
}

/** The entries of a word in ONE_MEANT: recordings on an entry said unlike the first are marked, so nothing brings them back. */
export function meantEntries(records) {
  const meant = pronunciations(records[0]);
  const isMeant = (record) => [...pronunciations(record)].some((ipa) => meant.has(ipa));
  const entries = records.map((record) => ({ entry: wiktionaryAudioEntry(record), fits: isMeant(record) })).filter(({ entry }) => entry);
  const kept = new Set(entries.filter(({ fits }) => fits).flatMap(({ entry }) => entry.files));
  for (const { entry, fits } of entries) {
    if (fits) continue;
    for (const [name, said] of entry.said) if (!kept.has(name)) said.add('unfit');
    entry.files = [];
  }
  return entries.map(({ entry }) => entry);
}

// ---------- The three sources together ----------

/**
 * The choice each word of a recordings.txt already has, for every recording the Commons checks still confirm. The build
 * and the sync start from these, so new sources and rules add words without changing any that learners hear today.
 */
export function keptChoices(recordingsText, commons) {
  const byTitle = new Map();
  for (const found of commons.values()) if (found) byTitle.set(found.title.replaceAll(' ', '_'), found);
  const kept = new Map();
  for (const line of recordingsText.split('\n')) {
    const match = /^([^\t]+)\ta=\*:([ub])(?:=([^\t#]+))?(?:#\d+\.\d+)?$/u.exec(line);
    if (!match) continue;
    const variety = match[2] === 'u' ? 'us' : 'uk';
    const found = byTitle.get(match[3] ?? `${STANDARD[variety]}${match[1].replaceAll(' ', '_')}.ogg`);
    if (found) kept.set(match[1], { chosen: new Map([['*', { ...found, variety }]]), ambiguous: false, pending: [] });
  }
  return kept;
}

/** The speaker a Lingua Libre title names, or null. */
const speakerOf = (title) => /^LL-Q1860 \(eng\)-([^-]+)-/u.exec(fileName(title))?.[1] ?? null;
const STEADY_FILES = 20;
const STEADY_SHARE = 0.99;

/**
 * Speakers whose variety is beyond doubt: at least STEADY_FILES of their recordings are labelled by English Wiktionary's
 * editors, and STEADY_SHARE of those the same, American or British. said maps each file to its labels.
 */
export function steadySpeakers(said) {
  const counts = new Map();
  for (const [name, labels] of said) {
    const speaker = speakerOf(name);
    const varieties = ['us', 'uk', 'other'].filter((variety) => labels.has(variety));
    if (!speaker || !varieties.length) continue;
    const count = counts.get(speaker) ?? counts.set(speaker, { us: 0, uk: 0, all: 0 }).get(speaker);
    count.all++;
    if (varieties.length === 1 && varieties[0] !== 'other') count[varieties[0]]++;
  }
  const steady = new Map();
  for (const [speaker, count] of counts) {
    if (count.all < STEADY_FILES) continue;
    for (const variety of ['us', 'uk']) if (count[variety] / count.all >= STEADY_SHARE) steady.set(speaker, variety);
  }
  return steady;
}

/** The Commons categories read whole. Every other one is small, or names no variety. */
export const COMMONS_CATEGORIES = ['U.S. English pronunciation', 'British English pronunciation', 'Lingua Libre pronunciation-eng'];

/**
 * Recordings by the wanted word their titles say, in its own case or in small letters: En-us-Two.ogg says two. Lingua
 * Libre titles write a word as it was shown to the speaker, so there Nice is not nice. speakers is steadySpeakers.
 */
export function commonsEntries(titles, wanted, speakers = new Map()) {
  const byWord = new Map();
  for (const name of titles) {
    const title = englishTitle(name);
    const variety = title?.variety ?? speakers.get(speakerOf(name));
    if (!variety || variety === 'other') continue;
    const own = englishKey(title.word);
    const word = wanted.has(own) || !title.variety ? own : own.toLocaleLowerCase('en');
    if (!wanted.has(word) || !saysWord(name, word)) continue;
    const said = new Set([variety]);
    const entry = byWord.get(word) ?? byWord.set(word, { keys: ['*'], ipa: new Set(), files: [], said: new Map() }).get(word);
    entry.files.push(name);
    entry.said.set(name, said);
  }
  const order = (entry) => (a, b) => (entry.said.get(a).has('us') ? 0 : 1) - (entry.said.get(b).has('us') ? 0 : 1) || Number(a.startsWith('LL-')) - Number(b.startsWith('LL-')) || (a < b ? -1 : 1);
  for (const entry of byWord.values()) entry.files.sort(order(entry));
  return byWord;
}

const NOTHING = { chosen: new Map(), ambiguous: false, pending: [] };

/**
 * One word's recording from its sources: { german, wiktionary, commons, twoWays }. The first source keeps what it
 * already gave. The others follow only for a spelling said one way, and all that English Wiktionary's editors say of
 * a file holds for it wherever it is found. An American recording from either comes before a British one.
 */
export function chooseFromSources({ german = [], wiktionary = [], commons = [], twoWays = false }, lookup) {
  const first = german.length ? chooseEnglishAudio(german, lookup) : NOTHING;
  if (first.chosen.size || first.ambiguous || first.pending.length) return first;
  if (twoWays) return { ...NOTHING, ambiguous: true };
  const entries = [...wiktionary, ...commons];
  const part = (american) => entries.map((entry) => ({ ...entry, files: entry.files.filter((name) => entry.said.get(name).has('us') === american) })).filter((entry) => entry.files.length);
  // The entries themselves come last: their labels rule files out, whichever part those are in.
  return chooseEnglishAudio([...part(true), ...part(false), ...entries], lookup);
}

/** Every record of one language in a Kaikki file that has a sound, one at a time. */
async function* spokenRecords(source, language) {
  const lines = createInterface({ input: createReadStream(source).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes(`"lang_code": "${language}"`)) continue;
    const record = JSON.parse(line);
    if (record.lang_code === language) yield record;
  }
}

const translationsOf = (record) => (record.translations ?? []).length + (record.senses ?? []).reduce((sum, sense) => sum + (sense.translations ?? []).length, 0);

/**
 * Every word that may have a recording, with its sources. german is the Kaikki dump of German Wiktionary, english the
 * Kaikki file of English Wiktionary's English entries, titles recordings by name alone (the files of COMMONS_CATEGORIES,
 * or those already checked), and words what wantedWords gives. weight orders the Commons checks: Essentials first, then
 * the most translated words.
 */
export async function readEnglishSources({ german, english, titles, words: { wanted, first } }) {
  const sources = new Map();
  const at = (word) => sources.get(word) ?? sources.set(word, { german: [], wiktionary: [], commons: [], twoWays: false }).get(word);
  const refused = new Set();
  for await (const record of spokenRecords(german, 'en')) {
    const word = englishKey(record.word);
    if (!isClean(word)) continue;
    const audio = englishAudioEntry(record);
    if (audio) at(word).german.push(audio);
    for (const sound of record.sounds ?? []) if (sound.audio && [...editorsSay(sound)].some((said) => said === 'other' || said === 'synthetic')) refused.add(fileName(sound.audio));
  }
  const records = new Map();
  const translations = new Map();
  const labels = new Map();
  for await (const record of spokenRecords(english, 'en')) {
    const word = englishKey(record.word);
    if (!wanted.has(word)) continue;
    translations.set(word, (translations.get(word) ?? 0) + translationsOf(record));
    for (const sound of record.sounds ?? []) {
      if (!sound.audio) continue;
      const name = fileName(sound.audio);
      const known = labels.get(name) ?? labels.set(name, new Set()).get(name);
      for (const label of labelled(sound)) known.add(label);
    }
    if (record.sounds) (records.get(word) ?? records.set(word, []).get(word)).push({ word: record.word, sounds: record.sounds });
  }
  const weight = new Map();
  for (const word of new Set([...wanted.keys(), ...sources.keys()])) {
    const lemmas = wanted.get(word) ?? [];
    weight.set(word, Math.max(translations.get(word) ?? 0, ...lemmas.map((lemma) => (translations.get(lemma) ?? 0) / 2)) + (first.has(word) ? 1e6 : 0));
  }
  for (const [word, all] of records) {
    const entries = ONE_MEANT.has(word) ? meantEntries(all) : all.map(wiktionaryAudioEntry).filter(Boolean);
    if (entries.length) at(word).wiktionary = entries;
  }
  for (const [word, entry] of commonsEntries(titles.filter((name) => !refused.has(fileName(name))), wanted, steadySpeakers(labels))) at(word).commons = [entry];
  const twoWays = new Set([...records].filter(([word, all]) => !ONE_MEANT.has(word) && saidTwoWays(all)).map(([word]) => word));
  for (const [word, from] of sources) from.twoWays = twoWays.has(word) || (wanted.get(word) ?? []).some((lemma) => twoWays.has(lemma));
  return { sources, weight };
}

/** The words the list is for, each with the lemmas it is a form of: the app's English dictionary, and every English Essentials word and phrase. */
export function wantedWords(dictionary, essentials) {
  const first = new Set(essentials.flatMap((text) => [...text.matchAll(/^ {2}english\((?:'((?:[^'\\]|\\.)*)'|"([^"]*)")/gmu)].map((match) => englishKey((match[1] ?? match[2]).replaceAll("\\'", "'")))));
  const wanted = new Map([...first].map((word) => [word, []]));
  for (const line of dictionary.split('\n')) {
    if (!line) continue;
    const [word, , lemmas = ''] = line.split('\t');
    wanted.set(englishKey(word), lemmas ? lemmas.split('|').map(englishKey) : []);
  }
  return { wanted, first };
}

/** wantedWords of the app as it stands in this repository. */
export function appWords() {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  return wantedWords(read('public/dictionary/en/words.txt'), ['enA1', 'enA2', 'enB1'].map((set) => read(`src/data/starterSets/${set}.ts`)));
}
