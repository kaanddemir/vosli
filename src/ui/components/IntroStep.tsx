import { useEffect, useRef } from 'preact/hooks';
import type { Issue } from '../../core/issues';
import { doubtFrom } from '../../core/practice/selection';
import type { Word } from '../../data/types';
import { t } from '../../i18n/strings';
import { meaningLang, textIn, wordLang } from '../workspace';
import { PracticeView } from './PracticeView';
import { usePreparedPronunciation } from './SpeakerButton';
import { meaningsOf, wordLabel } from './WordList';

/** A press this soon still belongs to the screen before. */
const SETTLE_MS = 250;

/**
 * A new word, shown with its meaning before it is ever asked. There is nothing to answer, so nothing is graded: the
 * learner reads, may listen, and goes on. The same frame as a question, so the session does not jump around it.
 */
export function IntroStep({ word, issues, done, total, onNext, onClose }: { word: Word; issues: readonly Issue[]; done: number; total: number; onNext: () => void; onClose: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const shownAt = useRef(performance.now());
  usePreparedPronunciation();

  // Enter goes on, as everywhere in a session. Held down, it must not run through words unread.
  useEffect(() => {
    button.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);

  // An article the dictionary doubts is not taught as fact.
  const doubtful = doubtFrom(issues).article;
  const label = doubtful ? word.term : wordLabel(word);
  const meaning = meaningsOf(word);
  return (
    <PracticeView
      heading={t.home.smartReview}
      done={done}
      total={total}
      cue={t.review.introCue}
      question={label}
      questionLang={wordLang(word.language)}
      feedback={{ kind: 'revealed', title: '', speak: doubtful ? { language: word.language, term: word.term, article: null, pos: word.pos } : word, ...(issues.length > 0 ? { caution: t.practice.dictionaryCautionPlain } : {}) }}
      answerArea={<p class="intro-meaning" {...textIn(meaningLang(word.language))} data-testid="intro-meaning">{meaning}</p>}
      announcement={`${t.review.introCue}: ${label}. ${t.practice.meaning}: ${meaning}`}
      actionLabel={t.practice.next}
      actionRef={button}
      onAction={() => {
        if (performance.now() - shownAt.current >= SETTLE_MS) onNext();
      }}
      onClose={onClose}
    />
  );
}
