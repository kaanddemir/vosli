import type { AudioRules, Variety } from '../audioRules';

const VARIETY_OF: Readonly<Record<string, Variety>> = { u: 'us', b: 'uk' };
const PREFIX: Readonly<Record<Variety, string>> = { us: 'En-us-', uk: 'En-uk-' };

const straight = (text: string) => text.normalize('NFC').trim().replace(/[’ʼ]/gu, "'");

export const englishAudio: AudioRules = {
  // A letter for the variety, then nothing for the usual En-us-<word>.ogg or = and the whole title.
  file(lemma, code) {
    const variety = VARIETY_OF[code[0] ?? ''];
    if (!variety || (code.length > 1 && code[1] !== '=')) return null;
    return { title: code.length === 1 ? `${PREFIX[variety]}${lemma}.ogg` : code.slice(2).replaceAll('_', ' '), variety };
  },
  titles: [/^en-(?:us|uk|gb)-(.+)$/iu, /^LL-Q1860 \(eng\)-[^-]+-(.+)$/u],
  // One kind of apostrophe, and none of the German case rules.
  heard: (text) => straight(text).toLocaleLowerCase('en'),
  // As saved, then in lower case and with a capital first letter, so monday finds Monday; a spelling English tells
  // apart by case alone, Polish and polish, still finds its own line first.
  lookups(lemma) {
    const saved = straight(lemma);
    const lower = saved.toLocaleLowerCase('en');
    return new Set([saved, lower, lower.charAt(0).toLocaleUpperCase('en') + lower.slice(1)]);
  },
  genders: {},
};
