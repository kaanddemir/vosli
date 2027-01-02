import { useEffect, useRef, useState } from 'preact/hooks';
import { newId } from '../../core/id';
import type { Validate } from '../../core/issues';
import { evaluateAnswer } from '../../core/practice/answers';
import { buildRound, doubtFrom, shuffled, type RoundItem } from '../../core/practice/selection';
import { createSession, currentItem, dropWord, markHintUsed, nextQuestion, skipQuestion, submitAnswer, type PracticeSettings, type Session } from '../../core/practice/session';
import { variantsOf, type PracticeData } from '../../data/practice';
import { getWord, recordPracticeAttempt } from '../../data/repository';
import type { Word } from '../../data/types';
import { loadValidator } from '../../dictionary/loadDictionary';
import { eligibilityOf, settingsFor } from '../components/PracticeSetup';
import { loadAudioIndex } from '../components/SpeakerButton';
import { useDb } from '../dbContext';
import type { StudyChoice } from '../practiceStorage';
import { useLearningLanguage } from '../workspace';
import type { Kept } from './useKept';

function lastAskedOf(session: Session): RoundItem | null {
  const last = session.items.filter((entry) => entry.attempts > 0).at(-1);
  return last ? { wordId: last.wordId, track: last.track } : null;
}

/** A round answered by typing, from reading or by ear. Its answers go to the history, never to a schedule. */
export function useTypedRound({ latest, set }: Kept<Session>, data: PracticeData | null, words: Map<string, Word>) {
  const db = useDb();
  const language = useLearningLanguage();
  const moving = useRef(false);
  const [saveFailed, setSaveFailed] = useState<unknown>(null);
  // Set once the learner has moved on from an answer: from then on a listening question plays as it appears.
  // A new round and a reloaded one start false, so their first recording waits for a tap.
  const [movedOn, setMovedOn] = useState(false);

  // A dictionary that missed the wait for the data still helps answers once it is here: color for colour.
  const lateValidator = useRef<Validate | null>(null);
  const missed = data !== null && data.validate === null;
  useEffect(() => {
    if (missed) void loadValidator(language).then((validate) => (lateValidator.current = validate));
  }, [missed, language]);

  /** A round of the chosen words, or of the given questions alone. */
  const begin = async (fresh: PracticeData, settings: PracticeSettings, study: StudyChoice, only: readonly RoundItem[] | null) => {
    const lastAsked = latest.current ? lastAskedOf(latest.current) : null;
    // Listening is asked from the typed settings with only the question kind changed, and those settings are
    // what the round keeps, so the typed question type is still there afterwards.
    const chosen = study.study === 'listen' ? settingsFor(settings, study) : settings;
    const audio = chosen.mode === 'listen' ? await loadAudioIndex(language) : null;
    const { eligible } = eligibilityOf(fresh, chosen, audio);
    const active = new Set(fresh.words.map((word) => word.id));
    const round = only
      ? shuffled(only.filter((entry) => active.has(entry.wordId)), Math.random)
      : buildRound({ words: eligible, mode: chosen.mode, count: chosen.count, history: fresh.history, doubtOf: (id) => doubtFrom(fresh.flagged.get(id) ?? []), random: Math.random, lastAsked });
    setSaveFailed(null);
    setMovedOn(false);
    set(round.length > 0 ? createSession(newId(), settings, round) : null);
  };

  const answer = (text: string) => {
    const session = latest.current;
    const item = session && currentItem(session);
    const word = item && words.get(item.wordId);
    if (!session || !item || !word || session.answered) return;
    const typed = text.trim();
    const evaluation = evaluateAnswer(word, item.track, typed, { library: data?.words ?? [], doubt: doubtFrom(data?.flagged.get(word.id) ?? []), variants: variantsOf(word, data?.validate ?? lateValidator.current) });
    setSaveFailed(null);
    set(submitAnswer(session, typed, evaluation));
    // Listening keeps its results in the round alone: nothing about it is written anywhere.
    if (item.track === 'listen') return;
    // Shown at once and saved behind it. This writes to the history table only, so it cannot touch a schedule.
    recordPracticeAttempt(db, { wordId: item.wordId, track: item.track, at: Date.now(), result: evaluation.result, ...(session.hinted ? { hinted: true } : {}), ...(item.attempts > 0 ? { retry: true } : {}) }).catch((error: unknown) => {
      console.error(error);
      setSaveFailed(error);
    });
  };

  /** Goes on, skipping a word deleted in the meantime and using its latest text if it was edited. */
  const settleOn = async (start: Session) => {
    if (moving.current) return;
    moving.current = true;
    try {
      let next = start;
      for (let item = currentItem(next); item; item = currentItem(next)) {
        const word = await getWord(db, item.wordId, language);
        if (word) {
          words.set(word.id, word);
          break;
        }
        next = dropWord(next, item.wordId);
      }
      setSaveFailed(null);
      setMovedOn(true);
      set(next);
    } finally {
      moving.current = false;
    }
  };

  const advance = () => {
    if (latest.current?.answered) void settleOn(nextQuestion(latest.current));
  };
  /** Passes over a question whose recording will not play. It is not an answer, so nothing counts it. */
  const skip = () => {
    if (latest.current && !latest.current.answered) void settleOn(skipQuestion(latest.current));
  };
  const hint = () => {
    if (latest.current) set(markHintUsed(latest.current));
  };

  return { saveFailed, movedOn, begin, answer, advance, skip, hint };
}
