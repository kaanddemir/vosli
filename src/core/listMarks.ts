/** Marks that number or point out the lines of a list. They are not part of the words in it. */

const BULLET = /^[•●○▪▫◦‣⁃∙·]\s*(?=\S)/u;
/** Also ordinary punctuation, so it is only a bullet where nearly every line has one. */
const DASH_BULLET = /^[*–—-]\s+(?=\S)/u;
const NUMBER = /^(\d{1,4})\s*[.)]\s+(?=\S)/u;
const NEARLY_ALL = 0.8;

/**
 * The entries of a list without their marks. Numbers go only when they count up through the whole list and stand
 * before different words: 1. Mai and 2. Mai are dates, and a single 1. Klasse belongs to its word.
 */
export function withoutListMarks(entries: readonly string[]): string[] {
  const filled = entries.filter((entry) => entry.trim()).length;
  const most = (count: number) => count > 1 && count >= filled * NEARLY_ALL;
  const dashes = most(entries.filter((entry) => DASH_BULLET.test(entry)).length);
  const plain = entries.map((entry) => (dashes ? entry.replace(DASH_BULLET, '') : entry.replace(BULLET, '')));

  const numbered = plain.flatMap((entry) => {
    const match = NUMBER.exec(entry);
    return match ? [{ number: Number(match[1]), rest: entry.slice(match[0].length) }] : [];
  });
  const marked = entries.filter((entry, index) => NUMBER.test(plain[index]!) || plain[index] !== entry).length;
  const follows = numbered.map(({ number }, index) => index > 0 && number === numbered[index - 1]!.number + 1);
  // Each lesson of a list may start again at 1.
  const counting = numbered.every(({ number }, index) => index === 0 || follows[index] || number === 1) && follows.filter(Boolean).length * 2 >= numbered.length;
  const different = new Set(numbered.map(({ rest }) => rest)).size >= numbered.length * 0.9;
  return numbered.length > 1 && most(marked) && counting && different ? plain.map((entry) => entry.replace(NUMBER, '')) : plain;
}
