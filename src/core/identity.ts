/** One of the articles of the word's learning language, as languages/capabilities.ts lists them. */
export type Article = string;

/** NFC with trimmed, collapsed whitespace. Never changes case: morgen and Morgen are different words. */
export function normalizeText(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** The text of a cell, or nothing where a dash only says that the cell is empty. */
export const withoutPlaceholder = (value: string): string => (/^[-–—]+$/u.test(value.trim()) ? '' : normalizeText(value));

/** Removes closing ? and ! so the same word listed as "Was" and "Was?" stays one record. */
export function stripClosingPunctuation(value: string): string {
  return normalizeText(value).replace(/[?!]+$/u, '').trimEnd();
}

/**
 * The key that decides whether two vocabulary rows are the same word.
 * der See and die See differ by article; essen and das Essen differ by case and article.
 */
export function identityKey(term: string, article: Article | null, senseTag: string | null = null): string {
  const base = `${stripClosingPunctuation(term)}|${article ?? ''}`;
  return senseTag ? `${base}|${normalizeText(senseTag)}` : base;
}
