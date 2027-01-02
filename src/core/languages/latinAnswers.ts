import { foldForSearch } from '../fold';
import { hit, isTypo, type Evaluation } from '../practice/evaluation';

export const sameLetters = (a: string, b: string): boolean => foldForSearch(a) === foldForSearch(b);

/** A Turkish letter typed without its mark, or one letter wrong. Meanings follow the same rule in German and English. */
export function latinNearMeaning(targets: readonly string[], typed: readonly string[]): Evaluation {
  const some = (close: (key: string, target: string) => boolean) => targets.some((target) => typed.some((key) => close(key, target)));
  return hit(some(sameLetters) ? 'transliteration' : some(isTypo) ? 'typo' : 'wrong');
}
