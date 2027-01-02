import { useCallback, useRef, useState } from 'preact/hooks';
import type { LearningLanguage } from '../../core/languages/capabilities';
import { useLearningLanguage } from '../workspace';

export interface Kept<T> {
  value: T | null;
  /** The newest value, for what runs after a wait or from an event of an older render. */
  latest: { current: T | null };
  set(next: T | null): void;
}

/** A round, a test or a run of cards: kept in this tab only, so a reload brings it back. It never reaches the database. */
export function useKept<T>(save: (language: LearningLanguage, value: T | null) => void): Kept<T> {
  const language = useLearningLanguage();
  const latest = useRef<T | null>(null);
  const [value, setValue] = useState<T | null>(null);
  const set = useCallback((next: T | null) => {
    latest.current = next;
    setValue(next);
    save(language, next);
  }, [language, save]);
  return { value, latest, set };
}
