import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { currentCard, restartCards, reviveCardSession, type CardSession } from '../../core/practice/cards';
import { doubtFrom, type RoundItem } from '../../core/practice/selection';
import { currentItem, doneCount, isFinished, retriesWaiting, reviveSession, roundSize, summarize, type PracticeSettings, type Session } from '../../core/practice/session';
import { currentQuestion, reviveTest, scoreTest, shownPick, testHasProgress, type TestSession } from '../../core/practice/test';
import { player } from '../../audio/pronunciation';
import { loadPracticeData, type PracticeData } from '../../data/practice';
import { validatorWithin } from '../../dictionary/loadDictionary';
import { t } from '../../i18n/strings';
import { CardStudy } from '../components/CardStudy';
import { ConfirmDialog } from '../components/Modal';
import { DEFAULT_SETTINGS, PracticeSetup, settingsFor } from '../components/PracticeSetup';
import { PracticeSummary } from '../components/PracticeSummary';
import { QuestionStep } from '../components/QuestionStep';
import { LoadError, Screen } from '../components/Screen';
import { TestStep } from '../components/TestStep';
import { TestSummary } from '../components/TestSummary';
import { useDb } from '../dbContext';
import { failureText } from '../failureText';
import { restoreSettings, withKnownScope } from '../practice/settings';
import { useCards } from '../practice/useCards';
import { useKept } from '../practice/useKept';
import { useTest } from '../practice/useTest';
import { useTypedRound } from '../practice/useTypedRound';
import { readSavedCards, readSavedSession, readSavedTest, readStudyChoice, saveCards, saveSession, saveSettings, saveStudyChoice, saveTest, type StudyChoice } from '../practiceStorage';
import { hrefFor } from '../router';
import { useLoad } from '../useLoad';
import { useLearningLanguage } from '../workspace';

/** Practice does not wait longer than this for the dictionary. Words then simply go unchecked. */
const DICTIONARY_WAIT_MS = 2000;

const goHome = () => {
  location.hash = hrefFor('home');
};

const hasAnswers = (session: Session) => session.items.some((entry) => entry.attempts > 0);

/** The setup, and whichever study it starts: a typed or listening round, cards or a test. Only one is ever open. */
export function PracticeScreen() {
  const db = useDb();
  const language = useLearningLanguage();
  const [storedSettings, setSettingsState] = useState<PracticeSettings>(DEFAULT_SETTINGS);
  const [study, setStudyState] = useState<StudyChoice>(() => readStudyChoice(language));
  const [closing, setClosing] = useState(false);
  const [starting, setStarting] = useState(false);
  const keptSession = useKept<Session>(saveSession);
  const keptCards = useKept<CardSession>(saveCards);
  const keptTest = useKept<TestSession>(saveTest);
  const { value: session, set: setSession } = keptSession;
  const { value: cards, set: setCards } = keptCards;
  const { value: test, set: setTest } = keptTest;

  const changeSettings = useCallback((next: PracticeSettings) => {
    setSettingsState(next);
    saveSettings(language, next);
  }, [language]);
  const changeStudy = (next: StudyChoice) => {
    setStudyState(next);
    saveStudyChoice(language, next);
  };

  const readData = useCallback(async () => loadPracticeData(db, await validatorWithin(language, DICTIONARY_WAIT_MS), language), [db, language]);

  const { state, reload } = useLoad(async () => {
    const data = await readData();
    const active = new Set(data.words.map((word) => word.id));
    const restoredSession = reviveSession(readSavedSession(language), active);
    const restoredTest = restoredSession ? null : reviveTest(readSavedTest(language), active);
    setSession(restoredSession);
    setTest(restoredTest);
    setCards(restoredSession || restoredTest ? null : reviveCardSession(readSavedCards(language), active));
    const kept = restoredSession?.settings ?? restoredTest?.settings;
    if (kept) setSettingsState(kept);
    else {
      const saved = restoreSettings(data, language);
      const usable = withKnownScope(saved, data);
      if (usable === saved) setSettingsState(saved);
      else changeSettings(usable);
    }
    return data;
  }, [readData, language]);
  const [fresh, setFresh] = useState<PracticeData | null>(null);
  const data = fresh ?? (state.status === 'ready' ? state.data : null);
  const settings = useMemo(() => (data ? withKnownScope(storedSettings, data) : storedSettings), [storedSettings, data]);
  const words = useMemo(() => new Map((data?.words ?? []).map((word) => [word.id, word])), [data]);

  const typedRound = useTypedRound(keptSession, data, words);
  const cardStudy = useCards(keptCards, words);
  const testStudy = useTest(keptTest);

  const leave = useCallback(() => {
    player().stop();
    setSession(null);
    setCards(null);
    setTest(null);
    goHome();
  }, [setSession, setCards, setTest]);

  /** Once something is answered, leaving a round or a test is confirmed first. */
  const askToClose = useCallback(() => {
    const [round, open] = [keptSession.latest.current, keptTest.latest.current];
    if (open ? testHasProgress(open) : round && !isFinished(round) && hasAnswers(round)) setClosing(true);
    else leave();
  }, [leave, keptSession.latest, keptTest.latest]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An open dialog or popover handles its own Escape.
      if (event.key === 'Escape' && !document.querySelector('dialog[open], :popover-open')) askToClose();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [askToClose]);

  /**
   * Starts one study at a time, on data read fresh. When a chosen collection has gone, or no difficult word is left,
   * asking about something else unannounced would be wrong, so the choice goes back to the learner instead.
   */
  const start = async (begin: (latest: PracticeData, current: PracticeSettings) => void | Promise<void>, anyChoice = false) => {
    if (starting) return;
    setStarting(true);
    try {
      const latest = await readData();
      const current = withKnownScope(storedSettings, latest);
      setFresh(latest);
      if (current !== storedSettings && !anyChoice) {
        changeSettings(current);
        setSession(null);
        setTest(null);
        return;
      }
      await begin(latest, current);
    } finally {
      setStarting(false);
    }
  };

  const beginCards = () => start((latest, current) => {
    setTest(null);
    cardStudy.begin(latest, settingsFor(current, study), study.direction);
  });

  const beginTest = () => start((latest, current) => {
    setSession(null);
    setCards(null);
    setClosing(false);
    testStudy.begin(latest, current);
  });

  /** Practising what a round or a test missed is a typed round of those questions alone; the test itself is over. */
  const beginRound = (only: readonly RoundItem[] | null = null) => start(async (latest, current) => {
    await typedRound.begin(latest, current, study, only);
    setTest(null);
  }, only !== null);

  /** The round's answers may have changed which words are difficult, so the setup shows them read fresh. */
  const backToSetup = () => (starting ? undefined : start(() => undefined).finally(() => setSession(null)));

  if (state.status === 'loading' && !data) return <Screen title={null} />;
  if (state.status === 'error' || !data) {
    return (
      <Screen title={t.practice.title}>
        <LoadError onRetry={() => void reload()} />
      </Screen>
    );
  }

  if (cards) {
    const id = currentCard(cards);
    const cardWord = id ? words.get(id) ?? null : null;
    return (
      <CardStudy
        session={cards}
        word={cardWord}
        doubtfulArticle={cardWord ? doubtFrom(data.flagged.get(cardWord.id) ?? []).article : false}
        notice={cardStudy.notice}
        onMove={cardStudy.move}
        onDirection={() => setCards({ ...cards, direction: cards.direction === 'to_word' ? 'to_meaning' : 'to_word' })}
        onHidden={() => setCards({ ...cards, hidden: !cards.hidden })}
        onRestart={() => cardStudy.change(restartCards(cards))}
        onSetup={() => cardStudy.change(null)}
        onClose={leave}
      />
    );
  }

  if (test) {
    const question = currentQuestion(test);
    if (!question) {
      const { missed } = scoreTest(test);
      return (
        <TestSummary test={test} onClose={leave}>
          <button type="button" class="btn btn-primary btn-block" onClick={() => void beginTest()}>{t.practice.test.again}</button>
          {missed.length > 0 && <button type="button" class="btn btn-block" onClick={() => void beginRound(missed.map(({ question: entry }) => ({ wordId: entry.wordId, track: entry.kind })))}>{t.practice.test.missedRound}</button>}
          <button type="button" class="btn btn-quiet btn-block" onClick={() => setTest(null)}>{t.practice.changeSettings}</button>
        </TestSummary>
      );
    }
    const { at } = test;
    return (
      <>
        <TestStep question={question} stepKey={`${test.id}:${at}`} at={at} total={test.questions.length} answered={shownPick(test)} last={at === test.questions.length - 1} onPick={testStudy.answer} onBlank={(index) => testStudy.answer(index, 'blank')} onNext={(index) => void testStudy.advance(index)} onClose={askToClose} />
        {closing && testHasProgress(test) && (
          <ConfirmDialog
            title={t.practice.test.closeTitle}
            body={<p class="dialog-warning">{t.practice.test.closeBody}</p>}
            confirmLabel={t.practice.closeConfirm}
            cancelLabel={t.practice.keepGoing}
            onConfirm={leave}
            onCancel={() => setClosing(false)}
          />
        )}
      </>
    );
  }

  if (session && isFinished(session)) {
    const summary = summarize(session);
    return (
      <PracticeSummary summary={summary} wordOf={(id) => words.get(id)} onClose={leave}>
        <button type="button" class="btn btn-primary btn-block" onClick={() => void beginRound()}>{t.practice.anotherRound}</button>
        {summary.toReview.length > 0 && <button type="button" class="btn btn-block" onClick={() => void beginRound(summary.toReview.map(({ wordId, track }) => ({ wordId, track })))}>{t.practice.missedRound}</button>}
        <button type="button" class="btn btn-quiet btn-block" onClick={() => void backToSetup()}>{t.practice.changeSettings}</button>
      </PracticeSummary>
    );
  }

  const item = session && currentItem(session);
  const word = item && words.get(item.wordId);
  if (!session || !item || !word) {
    return <PracticeSetup data={data} settings={settings} study={study} onChange={changeSettings} onStudyChange={changeStudy} onStart={() => void (study.study === 'cards' ? beginCards() : study.study === 'test' ? beginTest() : beginRound())} />;
  }

  const { answered } = session;
  // Answers move it on, and so does a question passed over without one, which leaves the queue shorter.
  const stepKey = `${session.id}:${session.items.reduce((sum, entry) => sum + entry.attempts, 0)}:${session.queue.length}:${answered ? 'a' : 'q'}`;
  return (
    <>
      <QuestionStep
        word={word}
        track={item.track}
        listen={item.track === 'listen' ? { autoplay: typedRound.movedOn, onSkip: typedRound.skip, onEnd: askToClose } : undefined}
        issues={data.flagged.get(word.id) ?? []}
        stepKey={stepKey}
        answered={answered}
        hints={session.hints}
        done={doneCount(session)}
        total={roundSize(session)}
        retries={retriesWaiting(session)}
        tag={(answered ? answered.retry : item.attempts > 0) ? t.practice.retry : null}
        lastStep={answered !== null && session.queue.length === 1}
        saveMessage={typedRound.saveFailed !== null ? failureText(t.practice.saveFailed, typedRound.saveFailed) : null}
        onSubmit={typedRound.answer}
        onNext={typedRound.advance}
        onHint={typedRound.hint}
        onClose={askToClose}
      />
      {closing && hasAnswers(session) && (
        <ConfirmDialog
          title={t.practice.closeTitle}
          body={<p class="dialog-warning">{session.items.every((entry) => entry.track === 'listen') ? t.practice.closeBodyListen : t.practice.closeBody}</p>}
          confirmLabel={t.practice.closeConfirm}
          cancelLabel={t.practice.keepGoing}
          onConfirm={leave}
          onCancel={() => setClosing(false)}
        />
      )}
    </>
  );
}
