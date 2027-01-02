import { normalizeText } from './identity';

/** Text without its parentheses, then with their content kept: tatil (tatile çıkmak), (sich) freuen. */
export function withoutNotes(text: string): string[] {
  if (!/[()]/u.test(text)) return [text];
  const bare = normalizeText(text.replace(/\([^)]*\)?/gu, ' '));
  const kept = normalizeText(text.replace(/[()]/gu, ' '));
  return bare ? [bare, kept] : [kept];
}

/** Every way of writing an entry that counts as writing it: slashes offer alternatives. */
export const writtenForms = (text: string): string[] => withoutNotes(text).flatMap((form) => form.split('/')).map(normalizeText).filter(Boolean);
