import { foldForSearch } from './fold';
import { isLearningLanguage, type LearningLanguage } from './languages/capabilities';

/** What the header of a table says about its columns, in a pasted table, a CSV file or a PDF. */
export type HeaderRole = 'term' | 'article' | 'meaning' | 'plural';

const ROLE_WORDS: Readonly<Record<HeaderRole, readonly string[]>> = {
  term: ['kelime', 'kelimeler', 'sozcuk', 'sozcukler', 'ifade', 'wort', 'worter', 'vokabel', 'vokabeln', 'vokabular', 'begriff', 'ausdruck', 'word', 'words', 'vocabulary', 'vocab', 'term', 'expression', 'phrase', 'lemma'],
  article: ['artikel', 'article'],
  meaning: ['anlam', 'anlami', 'anlamlari', 'ceviri', 'cevirisi', 'karsilik', 'karsiligi', 'meaning', 'meanings', 'translation', 'translations', 'definition', 'bedeutung', 'bedeutungen', 'ubersetzung', 'ubersetzungen'],
  plural: ['cogul', 'plural', 'mehrzahl'],
};

/** Columns that stand beside the words and are never part of them. In a longer header they say what it is about: Word type. */
const SUPPLEMENTS: readonly string[] = [
  ...['nr', 'no', 'num', 'number', 'nummer', 'numara', 'sira', 'lfd', 'id'],
  ...['aussprache', 'pronunciation', 'telaffuz', 'okunus', 'okunusu', 'lautschrift', 'ipa', 'transcription', 'umschrift'],
  ...['beispiel', 'beispiele', 'beispielsatz', 'beispielsatze', 'example', 'examples', 'sentence', 'ornek', 'ornekler', 'cumle', 'satz'],
  ...['not', 'notlar', 'note', 'notes', 'notiz', 'notizen', 'anmerkung', 'comment'],
  ...['type', 'class', 'tur', 'turu', 'wortart', 'level', 'niveau', 'seviye'],
  ...['lektion', 'kapitel', 'thema', 'lesson', 'unit', 'chapter', 'topic', 'unite', 'ders', 'konu', 'datum', 'date', 'tarih'],
];

/**
 * Languages a column can be named after, in the interface languages and in their own. Which side they are on depends
 * on the workspace. Every learning language with a name of its own is here.
 */
const LANGUAGE_NAMES = {
  de: ['almanca', 'deutsch', 'german'],
  en: ['ingilizce', 'englisch', 'english'],
  tr: ['turkce', 'turkisch', 'turkish'],
  es: ['ispanyolca', 'spanisch', 'spanish', 'espanol', 'castellano'],
  fr: ['fransizca', 'franzosisch', 'french', 'francais'],
  it: ['italyanca', 'italienisch', 'italian', 'italiano'],
  pt: ['portekizce', 'portugiesisch', 'portuguese', 'portugues'],
  nl: ['felemenkce', 'hollandaca', 'niederlandisch', 'dutch', 'nederlands'],
  sv: ['isvecce', 'schwedisch', 'swedish', 'svenska'],
  pl: ['lehce', 'polnisch', 'polish', 'polski'],
  ru: ['rusca', 'russisch', 'russian', 'русский'],
  uk: ['ukraynaca', 'ukrainisch', 'ukrainian', 'українська'],
  el: ['yunanca', 'griechisch', 'greek', 'ελληνικά'],
  ar: ['arapca', 'arabisch', 'arabic', 'العربية', 'عربي'],
  fa: ['farsca', 'persisch', 'persian', 'farsi', 'فارسی'],
  he: ['ibranice', 'hebraisch', 'hebrew', 'עברית'],
  hi: ['hintce', 'hindi', 'हिन्दी', 'हिंदी'],
  ja: ['japonca', 'japanisch', 'japanese', '日本語'],
  ko: ['korece', 'koreanisch', 'korean', '한국어'],
  zh: ['cince', 'chinesisch', 'chinese', '中文', '汉语', '漢語'],
  la: ['latince', 'latein', 'latin'],
} as const satisfies Record<Exclude<LearningLanguage, 'other'>, readonly string[]> & Record<string, readonly string[]>;
type Named = keyof typeof LANGUAGE_NAMES;

const isNamed = (language: string): language is Named => language in LANGUAGE_NAMES;
/** Every word with its key, spelled the way a header cell is compared. */
const lookup = <K extends string>(lists: Readonly<Record<K, readonly string[]>>) =>
  new Map((Object.keys(lists) as K[]).flatMap((key) => lists[key].map((word) => [foldForSearch(word), key] as const)));
const roleOf = lookup(ROLE_WORDS);
const languageOf = lookup(LANGUAGE_NAMES);

interface HeaderCell {
  role?: HeaderRole | undefined;
  name?: Named | undefined;
  supplement?: boolean;
}

/** What one header cell says. A longer one, such as Deutsches Wort or Meaning (English), is read by its words. */
function readCell(cell: string): HeaderCell {
  const text = foldForSearch(cell).trim();
  const whole = text.replace(/\s/gu, '').replace(/[:.]$/u, '');
  if (whole === '#') return { supplement: true };
  const role = roleOf.get(whole);
  const name = languageOf.get(whole);
  if (role || name) return { role, name };
  const words = text.replace(/\(.*?\)/gu, ' ').split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  if (words.length === 0 || words.length > 3) return {};
  if (words.some((word) => SUPPLEMENTS.includes(word))) return { supplement: true };
  const roles = words.map((word) => roleOf.get(word));
  const found = (['meaning', 'term', 'plural', 'article'] as const).find((option) => roles.includes(option));
  if (found) return { role: found };
  const names = words.flatMap((word) => languageOf.get(word) ?? []);
  return names.length === 1 ? { name: names[0] } : {};
}

/** A column that belongs beside the words, such as numbers, a pronunciation or an example. */
export const isSupplement = (cell: string): boolean => readCell(cell).supplement === true;

/**
 * The role of each header cell, or null, and whether that is certain. The workspace's own language names the words,
 * or a plain word such as Kelime does. In the workspace for any language it is the one language named that has no
 * workspace of its own. Otherwise the header does not say which side is learned: the first language named stands in,
 * and unclear asks for a person. The language on the other side names the meanings, unless a word such as Anlam does.
 */
export function readHeader(cells: readonly string[], language: LearningLanguage): { roles: (HeaderRole | null)[]; unclear: boolean } {
  const read = cells.map(readCell);
  const names = [...new Set(read.flatMap(({ name }) => name ?? []))];
  const has = (role: HeaderRole) => read.some((cell) => cell.role === role);

  const own = isNamed(language) ? language : null;
  const open = own ? names.filter((name) => name !== 'tr') : names.filter((name) => !isLearningLanguage(name));
  const term = own && names.includes(own) ? own : has('term') ? undefined : open[0] ?? (own ? undefined : names[0]);
  const others = names.filter((name) => name !== term);
  const meaning = has('meaning') ? undefined : others.find((name) => name === 'tr') ?? others[0];
  const roles = read.map(({ role, name }) => role ?? (name === undefined ? null : name === term ? 'term' : name === meaning ? 'meaning' : null));
  return { roles, unclear: term !== undefined && term !== own && (own !== null || open.length !== 1) };
}

export const headerRoles = (cells: readonly string[], language: LearningLanguage): (HeaderRole | null)[] => readHeader(cells, language).roles;
