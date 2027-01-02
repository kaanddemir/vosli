const FOLDS: Record<string, string> = { ß: 'ss', ı: 'i' };

/**
 * Text without its special letters: fuss finds Fuß, ispanak finds ıspanak, cicek finds çiçek.
 * Turkish İ is handled by removing its combining dot after lowercasing.
 */
export function foldForSearch(value: string): string {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[ßı]/g, (letter) => FOLDS[letter]!)
    .replace(/\s+/g, ' ')
    .trim();
}

const SPELLED_OUT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** Fuer finds für: the usual way to type German on a keyboard without umlauts. schon and schön stay two. */
export const spelledOut = (value: string): string => foldForSearch(value.normalize('NFC').toLowerCase().replace(/[äöüß]/g, (letter) => SPELLED_OUT[letter]!));
