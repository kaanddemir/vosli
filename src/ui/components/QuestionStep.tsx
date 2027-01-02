import { useEffect, useRef, useState } from 'preact/hooks';
import type { Issue } from '../../core/issues';
import { hintsFor, type QuestionKind } from '../../core/practice/answers';
import { spokenStage } from '../../core/practice/hints';
import { doubtFrom } from '../../core/practice/selection';
import type { Answered } from '../../core/practice/session';
import { sameMeaning } from '../../core/meanings';
import type { Word } from '../../data/types';
import { t } from '../../i18n/strings';
import { player } from '../../audio/pronunciation';
import { PracticeView, type FeedbackLine, type FeedbackView, type ListenPrompt } from './PracticeView';
import { usePlaybackStatus, usePreparedPronunciation, usePronunciation, useAudioIndex } from './SpeakerButton';
import { wordLabel } from './WordList';
import { meaningLang, useLearningLanguage, wordLang } from '../workspace';
import { articlesOf, hasArticles, type LearningLanguage } from '../../core/languages/capabilities';

/** Keeps a masked right-to-left word in its own reading order inside the sentence that shows it. */
const isolated = (text: string) => `\u2068${text}\u2069`;

/** A quick second press of Enter is a double press, not someone who has read the feedback. */
const ENTER_SETTLE_MS = 250;

const isCoarse = () => matchMedia('(pointer: coarse)').matches;

const bareOrFull = (word: Word, doubtful: boolean) => (doubtful ? word.term : wordLabel(word));
const meaningList = (word: Word) => word.meanings.join(', ');
/** The saved word the answer turned out to be, in its language, then what it means. */
const otherWord = (label: string, meanings: readonly string[], language: LearningLanguage): FeedbackLine => ({ label: { text: label, lang: wordLang(language) }, text: meanings.join(', '), lang: meaningLang(language) });

function feedbackFor(answered: Answered, track: QuestionKind, word: Word, issues: readonly Issue[], synonymOnly: boolean): FeedbackView {
  const doubt = doubtFrom(issues);
  const { evaluation, typed, hinted, corrected } = answered;
  const lines: FeedbackLine[] = [];
  const stored = wordLabel(word);
  const shown = bareOrFull(word, doubt.article);
  const meaningTag = meaningLang(word.language);
  const wordLine = (label: string, text: string): FeedbackLine => ({ label: { text: label }, text, lang: wordLang(word.language) });
  const meanings = (label: string, text: string): FeedbackLine => ({ label: { text: label }, text, lang: meaningTag });
  /** The answer as a word, so its article can take its color. A doubtful article is left out, as in the text. */
  const answerWord = (full: boolean): FeedbackLine => ({ text: full ? stored : shown, lang: wordLang(word.language), word: full || !doubt.article ? word : { article: null, term: word.term } });
  // Heard only from feedback, after the answer. A doubted article is left out of its label, as it is from the text.
  const speak = doubt.article ? { language: word.language, term: word.term, article: null, pos: word.pos } : word;
  const otherLabel = evaluation.other ? `${evaluation.other.article ? `${evaluation.other.article} ` : ''}${evaluation.other.term}` : '';

  const offer = doubt.offers[0];
  const caution = issues.length === 0 ? {} : { caution: offer ? t.practice.dictionaryCaution(`${offer.article ? `${offer.article} ` : ''}${offer.term}`) : t.practice.dictionaryCautionPlain };

  // Heard, then checked: the spelling with its article and what it means are the answer, right or wrong.
  // The question's own button replays it, so no second speaker is added.
  if (track === 'listen') {
    const meaning = meanings(t.practice.meaning, meaningList(word));
    if (evaluation.correct) {
      if (evaluation.note === 'case') lines.push(wordLine(t.practice.caseNote, shown));
      if (evaluation.note === 'dictionary') lines.push(wordLine(t.practice.dictionaryNote, stored));
      if (evaluation.note === 'variant') lines.push(wordLine(t.practice.variantNote, stored));
      return { kind: 'correct', title: hinted ? t.practice.correctHinted : t.practice.correct, answer: answerWord(false), lines: [meaning, ...lines], ...caution };
    }
    if (typed === '') return { kind: 'revealed', title: t.practice.revealed, answer: answerWord(false), lines: [meaning], ...caution };
    const reason = evaluation.result in t.practice.reasons ? t.practice.reasons[evaluation.result as keyof typeof t.practice.reasons] : t.practice.wrong;
    if (evaluation.other) lines.push(otherWord(otherLabel, evaluation.other.meanings, word.language));
    if (hinted) lines.push({ text: t.practice.hintUsed });
    return { kind: 'wrong', title: reason, answer: answerWord(false), lines: [meaning, ...lines], ...caution };
  }

  // Smart Review schedules the word it asked for. Another right word is no mistake, but not that one either.
  if (synonymOnly) return { kind: 'revealed', title: t.review.synonym, answer: answerWord(false), lines: evaluation.other ? [otherWord(otherLabel, evaluation.other.meanings, word.language)] : [], ...caution, speak };

  if (evaluation.correct) {
    if (evaluation.result === 'also_valid') lines.push(wordLine(t.practice.alsoAsked, stored));
    if (evaluation.note === 'case') lines.push(wordLine(t.practice.caseNote, shown));
    if (evaluation.note === 'dictionary') lines.push(wordLine(t.practice.dictionaryNote, stored));
    if (evaluation.note === 'variant') lines.push(wordLine(t.practice.variantNote, stored));
    if (track === 'to_meaning') {
      const rest = word.meanings.filter((text) => !sameMeaning(text, typed));
      if (rest.length > 0 && rest.length < word.meanings.length) lines.push(meanings(t.practice.alsoMeans, rest.join(', ')));
    }
    return { kind: 'correct', title: hinted ? t.practice.correctHinted : corrected ? t.review.corrected : t.practice.correct, ...(track === 'article' ? { answer: answerWord(true) } : {}), lines, ...caution, speak };
  }

  // Nothing typed means the learner asked to see it. That counts as not recalled, but it is not a mistake.
  if (typed === '') return { kind: 'revealed', title: t.practice.revealed, answer: track === 'to_meaning' ? { text: meaningList(word), lang: meaningTag } : answerWord(track === 'article'), lines, ...caution, speak };

  const reason = evaluation.result in t.practice.reasons ? t.practice.reasons[evaluation.result as keyof typeof t.practice.reasons] : t.practice.wrong;
  if (evaluation.other) lines.push(otherWord(otherLabel, evaluation.other.meanings, word.language));
  if (hinted) lines.push({ text: t.practice.hintUsed });
  return { kind: 'wrong', title: reason, answer: track === 'to_meaning' ? { text: meaningList(word), lang: meaningTag } : answerWord(track === 'article'), lines, ...caution, speak };
}

/**
 * Only the visible part of the page counts while a phone keyboard is open. Fitting the session to it
 * keeps the question, the field and the next step on screen together. Zooming in is left alone.
 */
function useVisibleHeight() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const apply = () => {
      if (viewport.scale > 1.01) return root.style.removeProperty('--session-height');
      root.style.setProperty('--session-height', `${viewport.height}px`);
      if (viewport.offsetTop > 0) scrollTo(0, 0);
    };
    apply();
    viewport.addEventListener('resize', apply);
    return () => {
      viewport.removeEventListener('resize', apply);
      root.style.removeProperty('--session-height');
    };
  }, []);
}

/** What only a listening question needs from the screen. */
interface ListenOptions {
  /** Play as the question appears. Only after moving on from an answer, never for the first question or after a reload. */
  autoplay: boolean;
  onSkip: () => void;
  onEnd: () => void;
}

/** Failures in a row before ending the session is offered. */
const FAILURES_BEFORE_END = 2;

interface QuestionStepProps {
  /** The session's heading, when it is not Free Practice. */
  heading?: string;
  word: Word;
  track: QuestionKind;
  listen?: ListenOptions | undefined;
  /** Open dictionary warnings on this word. */
  issues: readonly Issue[];
  /** Changes with every question and every answer. */
  stepKey: string;
  answered: Answered | null;
  /** Hint stages shown for this attempt. */
  hints: number;
  done: number;
  total: number;
  retries: number;
  tag?: string | null;
  /** Nothing follows this feedback. */
  lastStep: boolean;
  saveMessage?: string | null;
  /** Smart Review only: the answer so far earned one more try. `text` stays in the field to be put right. */
  secondTry?: { text: string; message: string } | null;
  /** The question asks for one word in particular, so a synonym of it does not answer it. */
  exactWord?: boolean;
  onSubmit: (text: string) => void;
  onNext: () => void;
  onHint: () => void;
  onClose: () => void;
}

/**
 * One question and its feedback, the same for Free Practice and Smart Review. The screens decide what
 * an answer does; this decides how it is asked. It stays mounted between questions, so the field keeps
 * focus and a phone keeps its keyboard.
 */
export function QuestionStep({ heading, word, track, listen, issues, stepKey, answered, hints, done, total, retries, tag = null, lastStep, saveMessage = null, secondTry = null, exactWord = false, onSubmit, onNext, onHint, onClose }: QuestionStepProps) {
  const language = useLearningLanguage();
  // Empty until something is typed, so a reload during a second try finds the first answer again.
  const [draft, setDraft] = useState<{ key: string | null; text: string }>({ key: null, text: '' });
  const input = useRef<HTMLInputElement>(null);
  const answeredAt = useRef(0);
  const typed = draft.key === stepKey ? draft.text : (secondTry?.text ?? '');
  // The same text again would only be marked wrong, which a quick second press of Enter must not do.
  const unchanged = secondTry !== null && typed.trim() === secondTry.text.trim();
  const setTyped = (text: string) => setDraft({ key: stepKey, text });

  useVisibleHeight();

  // Ready before the first answer, so the speaker appears with the feedback rather than a moment later.
  usePreparedPronunciation();

  // A recording still playing belongs to the question just left. It stops as the next one appears.
  useEffect(() => () => player().stop(), [stepKey]);

  // Each new question starts with an empty field and the cursor in it. A phone answering by article keeps its keyboard down.
  useEffect(() => {
    if (answered) return;
    const field = input.current;
    if (!field) return;
    if (!isCoarse() || track !== 'article' || document.activeElement === field) {
      const frame = requestAnimationFrame(() => field.focus());
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [stepKey]);

  // Why there is one more try must be readable at once. On a small screen with large text it would start below the next step.
  const nudged = secondTry !== null;
  useEffect(() => {
    if (!nudged) return;
    // After the field above has taken focus, which scrolls too.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => document.getElementById('practice-nudge')?.scrollIntoView({ block: 'nearest' }));
    });
    return () => cancelAnimationFrame(frame);
  }, [nudged, stepKey]);

  /* ---------- Listening ---------- */
  const listening = track === 'listen';
  const audioIndex = useAudioIndex();
  const source = usePronunciation(listening ? word : null);
  const status = usePlaybackStatus(source?.key ?? null);
  // Kept for the question it happened on, so a new question starts clean while a failure stays until dealt with.
  const [failedAt, setFailedAt] = useState<{ key: string; offline: boolean } | null>(null);
  const [heardAt, setHeardAt] = useState<string | null>(null);
  const failuresInRow = useRef(0);

  useEffect(() => {
    if (!listening) return;
    if (status === 'playing') {
      failuresInRow.current = 0;
      setHeardAt(stepKey);
    }
    if (status === 'error') {
      failuresInRow.current++;
      setFailedAt({ key: stepKey, offline: player().getState().offline });
    }
  }, [status]);

  const play = (auto = false) => {
    if (!source) return;
    setFailedAt(null);
    player().play(source, { auto });
  };

  // Moving on plays the next recording, if the browser allows it. Declared after the stop above, so it runs after it.
  useEffect(() => {
    if (listening && listen?.autoplay && !answered && source) play(true);
  }, [stepKey]);

  // A word edited or removed from the dictionary since the round began has nothing left to play.
  const unavailable = listening && audioIndex !== null && source === null;
  const failed = failedAt?.key === stepKey ? failedAt : null;
  const listenPrompt: ListenPrompt | undefined = listening && listen
    ? {
        label: heardAt === stepKey || answered ? t.practice.listenAgain : t.practice.listen,
        status,
        ready: source !== null,
        failure: failed ? (failed.offline ? t.pronunciation.offline : t.pronunciation.failed) : unavailable ? t.pronunciation.failed : null,
        canEnd: failuresInRow.current >= FAILURES_BEFORE_END,
        onPlay: () => play(),
        onSkip: listen.onSkip,
        onEnd: listen.onEnd,
      }
    : undefined;

  const submit = (text: string) => {
    answeredAt.current = performance.now();
    onSubmit(text);
  };

  const onEnter = () => {
    if (answered) {
      if (performance.now() - answeredAt.current >= ENTER_SETTLE_MS) onNext();
    } else if (input.current?.value.trim() && !unchanged) {
      submit(input.current.value);
    } else if (listening) {
      // Nothing typed yet: Enter hears it again.
      play();
    }
  };

  /** Writes where the cursor is. Writing to the field itself keeps the cursor there through the next render. */
  const insertLetter = (letter: string, shift: boolean) => {
    const field = input.current;
    if (!field) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const wantsCapital = letter !== 'ß' && (shift || (word.article != null && /(^|\s)$/u.test(field.value.slice(0, start))));
    field.setRangeText(wantsCapital ? letter.toLocaleUpperCase('de') : letter, start, end, 'end');
    setTyped(field.value);
    field.focus();
  };

  const doubt = doubtFrom(issues);
  const feedback = answered ? feedbackFor(answered, track, word, issues, exactWord && answered.evaluation.result === 'also_valid') : null;
  const { letters, stages } = hintsFor(word, track);
  // A hinted question always shows at least the first stage, whatever count it was saved with.
  const level = hints > 0 ? Math.min(hints, stages.length) : 0;
  const hint = level > 0 ? stages[level - 1]! : null;
  const hintMore = level < stages.length;
  const hintSpoken = hint ? t.practice.hintSpoken(spokenStage(hint), letters) : null;

  const askHint = () => {
    if (answered || !hintMore) return;
    // The last stage is plain text, so a keyboard press on the button would leave focus nowhere. It goes back to the answer.
    const fromButton = level + 1 === stages.length && document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('practice-hint');
    onHint();
    if (fromButton) requestAnimationFrame(() => input.current?.focus());
  };
  // Asked by ear, the question has no text at all: only the instruction, which says whether a capital is due.
  const question = listening ? '' : track === 'to_word' ? meaningList(word) : track === 'article' ? word.term : bareOrFull(word, doubt.article);
  const texts = t.lang[language];
  const kind = track === 'to_word' && word.article && !doubt.article ? 'to_word_noun' : track;
  const cue = kind === 'listen' ? (word.article || word.pos === 'noun' ? t.practice.listenCue.noun : t.practice.listenCue.word) : kind === 'article' ? t.practice.articleCue : texts.cue[kind];
  // The listening cue is a whole instruction already.
  const ask = kind === 'listen' ? undefined : kind === 'article' ? t.practice.articleAsk : texts.ask[kind];
  const empty = typed.trim() === '';
  const say = feedback ? [feedback.title, feedback.answer ? `${t.practice.answerWas}: ${feedback.answer.text}` : '', ...(feedback.lines ?? []).map((line) => (line.label ? `${line.label.text}: ${line.text}` : line.text)), feedback.caution ?? '', saveMessage ?? ''].filter(Boolean).join('. ') : hintSpoken ?? secondTry?.message ?? (ask ? `${ask} ${question}` : cue);

  return (
    <PracticeView
      heading={heading}
      done={done}
      total={total}
      retries={retries}
      cue={cue}
      ask={ask}
      tag={tag}
      question={question}
      questionLang={track === 'to_word' ? meaningLang(language) : wordLang(language)}
      listen={listenPrompt}
      {...(track === 'article' ? { detail: meaningList(word), detailLang: meaningLang(language) } : {})}
      answer={answered ? answered.typed : typed}
      answerLang={track === 'to_meaning' ? meaningLang(language) : wordLang(language)}
      feedback={feedback}
      hint={hint && language === 'other' ? isolated(hint) : hint}
      hintSpoken={hintSpoken}
      hintMore={hintMore}
      hintAvailable={stages.length > 0}
      nudge={secondTry?.message ?? null}
      showLetters={hasArticles(language) && (track === 'to_word' || listening)}
      {...(track === 'article' ? { choices: articlesOf(language) } : {})}
      announcement={say}
      actionLabel={answered ? (lastStep ? t.practice.seeSummary : t.practice.next) : t.practice.check}
      actionDisabled={!answered && (empty || unchanged)}
      saveMessage={saveMessage}
      inputRef={input}
      onInput={setTyped}
      onEnter={onEnter}
      onAction={() => {
        if (answered) onNext();
        else submit(input.current?.value ?? '');
      }}
      onHint={askHint}
      onReveal={() => submit('')}
      onLetter={insertLetter}
      onChoice={submit}
      onClose={onClose}
    />
  );
}
