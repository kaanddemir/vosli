import { useRef } from 'preact/hooks';
import { newId } from '../../core/id';
import { buildQuestion, type TestQuestion } from '../../core/practice/choices';
import { buildRound } from '../../core/practice/selection';
import type { PracticeSettings } from '../../core/practice/session';
import { createTest, currentQuestion, dropWord, leaveBlank, nextTestQuestion, submitPick, type TestPick, type TestSession } from '../../core/practice/test';
import type { PracticeData } from '../../data/practice';
import { getWord } from '../../data/repository';
import { testPlanOf } from '../components/PracticeSetup';
import { useDb } from '../dbContext';
import { useLearningLanguage } from '../workspace';
import type { Kept } from './useKept';

/** A multiple-choice test. It only reads the database, and nothing about it is recorded. */
export function useTest({ latest, set }: Kept<TestSession>) {
  const db = useDb();
  const language = useLearningLanguage();
  const moving = useRef(false);

  /** Every question and its options are made here, once, so the test never changes under the learner, not even after a reload. */
  const begin = (data: PracticeData, settings: PracticeSettings) => {
    const plan = testPlanOf(data, settings);
    const round = buildRound({ words: plan.eligible, mode: settings.mode, count: settings.count, history: data.history, doubtOf: plan.doubtOf, random: Math.random, kindsOf: plan.kindsOf });
    const byId = new Map(data.words.map((word) => [word.id, word]));
    const questions = round.flatMap(({ wordId, track }): TestQuestion[] => {
      const target = byId.get(wordId);
      if (!target || track === 'listen') return [];
      const question = buildQuestion(plan.pool, target, track, { doubt: plan.doubtOf(target.id), preferred: plan.preferred, random: Math.random });
      return question ? [question] : [];
    });
    set(questions.length > 0 ? createTest(newId(), settings, questions) : null);
  };

  /** Records the answer once, and the question stays on screen with its answer shown. */
  const answer = (at: number, pick: TestPick) => {
    const current = latest.current;
    if (!current) return;
    const next = pick === 'blank' ? leaveBlank(current, at) : submitPick(current, at, pick);
    if (next !== current) set(next);
  };

  /** Moves on, past any question whose word was deleted meanwhile. */
  const advance = async (at: number) => {
    const current = latest.current;
    if (!current || moving.current) return;
    const next = nextTestQuestion(current, at);
    if (next === current) return;
    set(next);
    moving.current = true;
    try {
      for (let question = currentQuestion(next); question; ) {
        if (await getWord(db, question.wordId, language)) break;
        const now = latest.current;
        if (!now || now.id !== next.id) return;
        const settled = dropWord(now, question.wordId);
        set(settled);
        question = currentQuestion(settled);
      }
    } finally {
      moving.current = false;
    }
  };

  return { begin, answer, advance };
}
