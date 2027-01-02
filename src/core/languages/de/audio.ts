import type { AudioRules } from '../audioRules';
import type { GermanArticle } from './articles';

export const germanAudio: AudioRules = {
  file(lemma, code) {
    const base = `De-${lemma}`;
    return { title: code === '' ? `${base}.ogg` : /^\d$/u.test(code) ? `${base}${code}.ogg` : code.slice(1).replaceAll('_', ' ') };
  },
  titles: [/^de-(.+)$/iu, /^LL-Q188 \(deu\)-[^-]+-(.+)$/u],
  heard: (text) => text.toLocaleLowerCase('de'),
  // Exactly as saved, as the dictionary does.
  lookups: (lemma) => [lemma],
  genders: { der: 'm', die: 'f', das: 'n' } satisfies Record<GermanArticle, string>,
};
