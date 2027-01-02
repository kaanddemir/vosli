import type { Track } from '../practice/answers';
import { tracksFor } from '../practice/selection';
import { NO_DOUBT, type AnswerWord, type DictionaryDoubt } from '../practice/answers';
import { answeredToday, isDue, phaseOf, type FsrsState } from './fsrs';

/**
 * Decides what Smart Review may ask right now, from stored data alone. A card row exists only once a
 * skill has really been studied, so importing words schedules nothing: until then a skill is simply new.
 */
export type ItemKind = 'new' | 'learning' | 'review';

/** One session asks this many cards for the first time. It is not a daily limit: another session can follow at once. */
export const SESSION_SIZE = 20;

/** Recognising a word comes before producing it, and producing it before its article on its own. */
const INTRODUCTION_ORDER: readonly Track[] = ['to_meaning', 'to_word', 'article'];

export interface PlanWord extends AnswerWord {
  createdAt: number;
}

export interface PlanCard {
  wordId: string;
  track: Track;
  fsrs: FsrsState;
}

export interface Candidate {
  wordId: string;
  track: Track;
  kind: ItemKind;
  /** When the scheduler asked for it. For a new card, when the word was added. */
  since: number;
  /** The first question ever of a word, which is what a daily goal counts. */
  newWord?: true;
}

export interface ReviewPlan {
  /** What is due now, at most one card per word: the others of that word wait for another day. */
  due: Candidate[];
  /** At most one per word: the next skill of a word with nothing else going on. */
  fresh: Candidate[];
}

interface PlanInput {
  words: readonly PlanWord[];
  cards: readonly PlanCard[];
  doubtOf?: (wordId: string) => DictionaryDoubt;
  /** Words kept out of this plan, such as those with an open dictionary warning. */
  leftOut?: (wordId: string) => boolean;
  now: number;
}

const started = (card: PlanCard | undefined): card is PlanCard => card !== undefined && phaseOf(card.fsrs) !== 'new';

const byKey = (a: Candidate, b: Candidate) => (a.wordId < b.wordId ? -1 : a.wordId > b.wordId ? 1 : a.track < b.track ? -1 : 1);
/** Cards in learning first because their timing is shortest, then reviews with the longest overdue first. */
const byUrgency = (a: Candidate, b: Candidate) => Number(a.kind === 'review') - Number(b.kind === 'review') || a.since - b.since || byKey(a, b);

/**
 * One skill of a word a day. Feedback on one shows the answer to the others, so once a word has been answered, its
 * other skills wait for the next study day, due or new. Only a learning step goes on: it is minutes away, and it
 * is the same skill. A second skill is also not introduced while another is still being learned or due. Cards for a
 * skill a word can no longer be asked, such as an article it lost, are never asked.
 *
 * Producing a German word already asks for its article. A question about the article alone is only introduced once a
 * mistake has made a card for it; one already being learned goes on as it was.
 */
export function planReview({ words, cards, doubtOf = () => NO_DOUBT, leftOut = () => false, now }: PlanInput): ReviewPlan {
  const byWord = new Map<string, PlanCard[]>();
  for (const card of cards) {
    const list = byWord.get(card.wordId);
    if (list) list.push(card);
    else byWord.set(card.wordId, [card]);
  }

  const plan: ReviewPlan = { due: [], fresh: [] };
  for (const word of words) {
    if (leftOut(word.id)) continue;
    const tracks = tracksFor(word, 'mixed', doubtOf(word.id));
    const own = byWord.get(word.id) ?? [];
    const cardOf = (track: Track) => own.find((card) => card.track === track);
    const active = tracks.map(cardOf).filter(started);
    const answered = own.some((card) => started(card) && answeredToday(card.fsrs, now));
    const dueNow = active
      .filter((card) => isDue(card.fsrs, now) && (!answered || phaseOf(card.fsrs) === 'learning'))
      .map((card): Candidate => ({ wordId: word.id, track: card.track, kind: phaseOf(card.fsrs) === 'review' ? 'review' : 'learning', since: card.fsrs.dueAt }))
      .sort(byUrgency);
    if (dueNow[0]) plan.due.push(dueNow[0]);
    if (answered || active.some((card) => phaseOf(card.fsrs) === 'learning' || isDue(card.fsrs, now))) continue;
    const next = INTRODUCTION_ORDER.find((track) => tracks.includes(track) && !started(cardOf(track)) && (track !== 'article' || cardOf(track) !== undefined));
    if (next) plan.fresh.push({ wordId: word.id, track: next, kind: 'new', since: word.createdAt, ...(own.some(started) ? {} : { newWord: true as const }) });
  }
  return plan;
}

/**
 * The next session: everything due first, most urgent first, and only then new questions, oldest words first. Of
 * those, at most `newWords` are words never asked before, which is how a daily goal shapes a session. The next
 * question types of words already started are not new words and are never held back by it.
 */
export function batchFrom({ due, fresh }: ReviewPlan, random: () => number, { size = SESSION_SIZE, newWords = Infinity }: { size?: number; newWords?: number } = {}): Candidate[] {
  // Words imported together share a date, and a shuffle keeps a list from always opening the same way.
  const keyed = fresh.map((candidate) => ({ candidate, key: random() })).sort((a, b) => a.candidate.since - b.candidate.since || a.key - b.key);
  let left = newWords;
  const allowed = keyed.map((entry) => entry.candidate).filter((candidate) => !candidate.newWord || left-- > 0);
  return [...[...due].sort(byUrgency), ...allowed].slice(0, size);
}
