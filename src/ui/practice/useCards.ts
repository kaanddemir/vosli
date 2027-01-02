import { useCallback, useState } from 'preact/hooks';
import { newId } from '../../core/id';
import { createCardSession, currentCard, dropCard, moveCard, type CardSession } from '../../core/practice/cards';
import { buildRound, doubtFrom } from '../../core/practice/selection';
import type { PracticeSettings } from '../../core/practice/session';
import type { PracticeData } from '../../data/practice';
import { getWord } from '../../data/repository';
import type { Word } from '../../data/types';
import { t } from '../../i18n/strings';
import { eligibilityOf } from '../components/PracticeSetup';
import { useDb } from '../dbContext';
import type { StudyChoice } from '../practiceStorage';
import { useLearningLanguage } from '../workspace';
import type { Kept } from './useKept';

/** Flashcards: only a place in an order of words. Nothing is answered, so nothing is recorded. */
export function useCards(cards: Kept<CardSession>, words: Map<string, Word>) {
  const db = useDb();
  const language = useLearningLanguage();
  const [notice, setNotice] = useState<string | null>(null);
  const [, setChecked] = useState(0);
  const { latest, set } = cards;

  const change = useCallback((next: CardSession | null) => {
    setNotice(null);
    set(next);
  }, [set]);

  /** The same choice of words as a typed round, of which only the order is kept. */
  const begin = (data: PracticeData, settings: PracticeSettings, direction: StudyChoice['direction']) => {
    const { eligible } = eligibilityOf(data, settings);
    const round = buildRound({ words: eligible, mode: settings.mode, count: settings.count, history: data.history, doubtOf: (id) => doubtFrom(data.flagged.get(id) ?? []), random: Math.random });
    change(round.length > 0 ? createCardSession(newId(), direction, round.map((entry) => entry.wordId)) : null);
  };

  /** Reads the card on screen fresh: an edited word shows its new text, and a deleted one leaves for the next one along. */
  const check = useCallback(async (delta: -1 | 1) => {
    for (;;) {
      const landed = latest.current;
      const id = landed && currentCard(landed);
      if (!landed || !id) return;
      const word = await getWord(db, id, language);
      const now = latest.current;
      // Moved on meanwhile: the newer move checks its own card.
      if (!now || now.id !== landed.id || currentCard(now) !== id) return;
      if (word) {
        words.set(word.id, word);
        setChecked((value) => value + 1);
        return;
      }
      let next = dropCard(now, id);
      // Going back past a removed card lands on the one before it.
      if (delta === -1 && next.index === now.index && now.index > 0) next = { ...next, index: now.index - 1 };
      setNotice(t.practice.cards.removed);
      set(next.wordIds.length > 0 ? next : null);
    }
  }, [db, language, words, latest, set]);

  /** Moves at once, so a quick run of presses is never dropped, and checks the card it landed on behind it. */
  const move = useCallback((delta: -1 | 1) => {
    const current = latest.current;
    const next = current && moveCard(current, delta);
    if (!next || next === current) return;
    change(next);
    void check(delta);
  }, [change, check, latest]);

  return { notice, begin, change, move };
}
