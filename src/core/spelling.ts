/** What every language's spelling check shares: which words lie one typing slip away, and when to speak up. */

/** More close words than this means the typing could have been aiming at anything. */
export const MAX_SUGGESTIONS = 3;
/** Shorter words have too many close neighbours to call one of them the intended one. */
export const MIN_SPELL_LENGTH = 4;

/** Every text one slip away: a letter dropped, swapped with the next, replaced or added. */
export function slipsOf(word: string, letters: string): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < word.length; i++) {
    const before = word.slice(0, i);
    const after = word.slice(i + 1);
    found.add(before + after);
    if (i + 1 < word.length) found.add(before + word.charAt(i + 1) + word.charAt(i) + word.slice(i + 2));
    for (const letter of letters) found.add(before + letter + after);
  }
  for (let i = 0; i <= word.length; i++) for (const letter of letters) found.add(word.slice(0, i) + letter + word.slice(i));
  found.delete(word);
  return found;
}
