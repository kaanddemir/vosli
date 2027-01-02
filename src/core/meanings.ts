import { normalizeText } from './identity';
import { rulesOf } from './languages';
import type { LearningLanguage } from './languages/capabilities';

/**
 * How a meaning is read when deciding whether two are one. The Turkish way, so kir (dirt) and kır (countryside)
 * differ, and so do it and IT. A capital that only starts a word may be either I, since a meaning may be Turkish or
 * not: Idea and idea are one, as are Ispanak and ıspanak.
 */
function readings(text: string): string[] {
  const value = normalizeText(text);
  return [...new Set([value, value.replace(/(^|\P{L})I(?=\p{Ll})/gu, '$1i')].map((form) => form.toLocaleLowerCase('tr')))];
}

/** One meaning written twice, capitals aside. The only rule for it, wherever meanings are added, split or compared. */
export const sameMeaning = (a: string, b: string): boolean => {
  const other = readings(b);
  return readings(a).some((reading) => other.includes(reading));
};

/** Meanings to look others up in. It answers as sameMeaning does, without comparing with each one. */
export class MeaningSet {
  readonly #readings = new Set<string>();

  constructor(meanings: readonly string[] = []) {
    for (const meaning of meanings) for (const reading of readings(meaning)) this.#readings.add(reading);
  }

  has(text: string): boolean {
    return readings(text).some((reading) => this.#readings.has(reading));
  }

  /** Those that would be added, without adding them. */
  missing(meanings: readonly string[]): string[] {
    return new MeaningSet().add(meanings.filter((text) => !this.has(text)));
  }

  /** Adds those not there yet and returns them. The first way of writing one stays, and only its readings count. */
  add(meanings: readonly string[]): string[] {
    return meanings.filter((text) => {
      const forms = readings(text);
      if (forms.some((form) => this.#readings.has(form))) return false;
      for (const form of forms) this.#readings.add(form);
      return true;
    });
  }
}

/** The meanings to add to a list so that none is there twice. */
export const newMeanings = (known: readonly string[], added: readonly string[]): string[] => new MeaningSet(known).add(added);

/** Separators part meanings, except inside parentheses: sabah (gün, vakit) is one. */
export function splitMeanings(text: string, language: LearningLanguage): string[] {
  const { separators, open, close } = rulesOf(language).meaningMarks;
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (open.includes(char)) depth++;
    if (close.includes(char)) depth = Math.max(0, depth - 1);
    if (separators.includes(char) && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return newMeanings([], parts.map(normalizeText).filter(Boolean));
}
