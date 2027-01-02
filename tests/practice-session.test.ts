import { describe, expect, it } from 'vitest';
import type { Article } from '../src/core/identity';
import { evaluateAnswer, type AnswerWord, type Evaluation, type Track } from '../src/core/practice/answers';
import { ALL_WORDS, buildRound, doubtFrom, findDifficult, questionableIssues, tracksFor, wordsInScope, type HistoryEntry, type PracticeMode, type RoundItem, type SelectableWord } from '../src/core/practice/selection';
import { createSession, currentItem, doneCount, dropWord, isFinished, markHintUsed, MAX_ATTEMPTS, nextQuestion, retriesWaiting, reviveSession, roundSize, skipQuestion, submitAnswer, summarize, type PracticeSettings, type Session } from '../src/core/practice/session';

const RIGHT: Evaluation = { result: 'correct', correct: true, note: null, other: null };
const WRONG: Evaluation = { result: 'wrong', correct: false, note: null, other: null };
const settings: PracticeSettings = { mode: 'to_word', scope: ALL_WORDS, count: 20, includeFlagged: false };
const round = (...ids: string[]): RoundItem[] => ids.map((wordId) => ({ wordId, track: 'to_word' }));
const start = (...ids: string[]) => createSession('s', settings, round(...ids));

/** Plays a round through, returning what was asked in order. */
function play(session: Session, answer: (wordId: string, attempt: number) => 'right' | 'wrong' | 'hinted', limit = 500) {
  let state = session;
  const asked: string[] = [];
  while (!isFinished(state) && asked.length < limit) {
    const item = currentItem(state)!;
    asked.push(item.wordId);
    const how = answer(item.wordId, item.attempts);
    if (how === 'hinted') state = markHintUsed(state);
    state = nextQuestion(submitAnswer(state, 'x', how === 'wrong' ? WRONG : RIGHT));
  }
  return { state, asked };
}

describe('same-session retries', () => {
  it('a wrong answer comes back after a few other questions', () => {
    const { asked } = play(start('a', 'b', 'c', 'd', 'e', 'f'), (id, attempt) => (id === 'a' && attempt === 0 ? 'wrong' : 'right'));
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'a', 'e', 'f']);
  });

  it('a correct answer does not come back', () => {
    const { asked } = play(start('a', 'b', 'c'), () => 'right');
    expect(asked).toEqual(['a', 'b', 'c']);
  });

  it('never repeats a question straight away, for any round size', () => {
    for (let size = 2; size <= 8; size++) {
      const ids = Array.from({ length: size }, (_, i) => `w${i}`);
      for (const pattern of [() => 'wrong', (_: string, n: number) => (n === 0 ? 'wrong' : 'right'), (_: string, n: number) => (n < 2 ? 'hinted' : 'right')] as const) {
        const { asked } = play(start(...ids), pattern as () => 'wrong');
        asked.forEach((id, index) => {
          if (index > 0) expect(id, asked.join()).not.toBe(asked[index - 1]);
        });
      }
    }
  });

  it('can never loop: a question is asked at most three times and the round ends', () => {
    for (let size = 1; size <= 10; size++) {
      const ids = Array.from({ length: size }, (_, i) => `w${i}`);
      const { state, asked } = play(start(...ids), () => 'wrong');
      expect(isFinished(state)).toBe(true);
      expect(asked.length).toBeLessThanOrEqual(size * MAX_ATTEMPTS);
      for (const id of ids) expect(asked.filter((seen) => seen === id).length).toBeLessThanOrEqual(MAX_ATTEMPTS);
    }
  });

  it('a question alone in its round simply ends rather than repeating at once', () => {
    const { state, asked } = play(start('only'), () => 'wrong');
    expect(asked).toEqual(['only']);
    expect(summarize(state)).toMatchObject({ total: 1, firstWrong: 1, unresolved: 1 });
  });

  it('the last question of a round still gets its retry, with an earlier one asked between', () => {
    const { asked } = play(start('a', 'b', 'c'), (id, attempt) => (id === 'c' && attempt === 0 ? 'wrong' : 'right'));
    expect(asked.slice(0, 3)).toEqual(['a', 'b', 'c']);
    expect(asked.at(-1)).toBe('c');
    expect(asked).toHaveLength(5);
  });

  it('two words are enough to space out retries', () => {
    const { asked } = play(start('a', 'b'), (id, attempt) => (id === 'a' && attempt === 0 ? 'wrong' : 'right'));
    expect(asked).toEqual(['a', 'b', 'a']);
  });

  it('a correct answer after a hint is asked again, because it was not unaided', () => {
    const { state, asked } = play(start('a', 'b', 'c'), (id, attempt) => (id === 'a' && attempt === 0 ? 'hinted' : 'right'));
    expect(asked.filter((id) => id === 'a')).toHaveLength(2);
    expect(summarize(state)).toMatchObject({ firstClean: 2, firstHinted: 1, firstWrong: 0, recovered: 1, unresolved: 0 });
  });

  it('more hint stages stay one hinted attempt, and the next question starts without any', () => {
    let state = markHintUsed(markHintUsed(markHintUsed(start('a', 'b'))));
    expect(state).toMatchObject({ hinted: true, hints: 3 });
    state = submitAnswer(state, 'x', RIGHT);
    expect(state.answered?.hinted).toBe(true);
    expect(state.items[0]).toMatchObject({ first: 'hinted', last: 'hinted', attempts: 1 });
    expect(markHintUsed(state)).toBe(state);
    state = nextQuestion(state);
    expect(state).toMatchObject({ hinted: false, hints: 0 });
    expect(summarize(nextQuestion(submitAnswer(state, 'x', RIGHT)))).toMatchObject({ firstClean: 1, firstHinted: 1 });
  });

  it('a wrong answer after hints is still wrong, and its retry starts without hints', () => {
    let state = submitAnswer(markHintUsed(markHintUsed(start('a', 'b'))), 'x', WRONG);
    expect(state.items[0]).toMatchObject({ first: 'wrong' });
    state = nextQuestion(nextQuestion(submitAnswer(nextQuestion(state), 'x', RIGHT)));
    expect(currentItem(state)).toMatchObject({ wordId: 'a', attempts: 1 });
    expect(state).toMatchObject({ hinted: false, hints: 0 });
  });

  it('keeps hint stages through a reload, and reads an older saved round as one hint', () => {
    const active = (...ids: string[]) => new Set(ids);
    const state = markHintUsed(markHintUsed(start('a', 'b')));
    expect(reviveSession(JSON.parse(JSON.stringify(state)), active('a', 'b'))).toMatchObject({ hinted: true, hints: 2 });
    const { hints: _, ...older } = state;
    expect(reviveSession(JSON.parse(JSON.stringify(older)), active('a', 'b'))).toMatchObject({ hinted: true, hints: 1 });
    expect(reviveSession(JSON.parse(JSON.stringify({ ...state, hinted: false })), active('a', 'b'))).toMatchObject({ hinted: false, hints: 0 });
    expect(reviveSession(JSON.parse(JSON.stringify({ ...state, hints: 'x' })), active('a', 'b'))).toMatchObject({ hinted: true, hints: 1 });
  });

  it('a hint belongs to one attempt only', () => {
    let state = markHintUsed(start('a', 'b'));
    expect(state.hinted).toBe(true);
    state = submitAnswer(state, 'x', RIGHT);
    expect(state.answered?.hinted).toBe(true);
    state = nextQuestion(state);
    expect(state.hinted).toBe(false);
  });
});

describe('listening rounds', () => {
  const listening = (...ids: string[]) => createSession('s', settings, ids.map((wordId) => ({ wordId, track: 'listen' as const })));

  it('are built from the words given, each asked by ear', () => {
    const words = ['a', 'b', 'c'].map((id) => makeWord(id));
    const round = buildRound({ words, mode: 'listen', count: 2, history: [], doubtOf: () => ({ article: false, offers: [] }), random: () => 0.5 });
    expect(round).toHaveLength(2);
    expect(round.every((item) => item.track === 'listen')).toBe(true);
  });

  it('a skipped question is not wrong, not asked again and not counted', () => {
    let state = skipQuestion(markHintUsed(listening('a', 'b', 'c')));
    expect(currentItem(state)?.wordId).toBe('b');
    expect(state).toMatchObject({ hinted: false, hints: 0, answered: null });
    expect(roundSize(state)).toBe(2);
    state = nextQuestion(submitAnswer(state, 'x', WRONG));
    state = nextQuestion(submitAnswer(state, 'x', RIGHT));
    // b comes back once c is done; a never does.
    expect(currentItem(state)?.wordId).toBe('b');
    state = nextQuestion(submitAnswer(state, 'x', RIGHT));
    expect(isFinished(state)).toBe(true);
    expect(summarize(state)).toMatchObject({ total: 2, firstClean: 1, firstWrong: 1, recovered: 1, unresolved: 0 });
    expect(doneCount(state)).toBe(2);
  });

  it('a lone retry is never spaced by a skipped question', () => {
    let state = skipQuestion(listening('a', 'b'));
    state = submitAnswer(state, 'x', WRONG);
    // With nothing else to ask between, the round simply ends rather than bringing a back.
    expect(state.queue).toEqual([1]);
    expect(isFinished(nextQuestion(state))).toBe(true);
  });

  it('a retry skipped keeps its earlier answer, and nothing can be skipped once answered', () => {
    let state = nextQuestion(submitAnswer(listening('a', 'b', 'c', 'd', 'e'), 'x', WRONG));
    expect(skipQuestion(submitAnswer(state, 'x', RIGHT))).toEqual(submitAnswer(state, 'x', RIGHT));
    for (let i = 0; i < 3; i++) state = nextQuestion(submitAnswer(state, 'x', RIGHT));
    expect(currentItem(state)).toMatchObject({ wordId: 'a', attempts: 1 });
    state = skipQuestion(state);
    expect(state.items[0]).toMatchObject({ first: 'wrong' });
    expect(state.items[0]!.skipped).toBeUndefined();
    expect(roundSize(state)).toBe(5);
  });

  it('survive a reload, skips and hints included', () => {
    const state = markHintUsed(skipQuestion(listening('a', 'b')));
    const revived = reviveSession(JSON.parse(JSON.stringify(state)), new Set(['a', 'b']))!;
    expect(revived).toEqual(state);
    expect(roundSize(revived)).toBe(1);
    expect(reviveSession({ ...JSON.parse(JSON.stringify(state)), items: [{ wordId: 'a', track: 'listen', attempts: 0, first: null, last: null, skipped: 'yes' }] }, new Set(['a']))).toBeNull();
  });
});

describe('progress and summary', () => {
  it('progress counts original questions, and retries are counted apart', () => {
    let state = start('a', 'b', 'c');
    expect(doneCount(state)).toBe(0);
    state = submitAnswer(state, 'x', WRONG);
    expect(doneCount(state)).toBe(1);
    expect(state.answered?.retry).toBe(false);
    expect(retriesWaiting(state)).toBe(1);
    state = nextQuestion(state);
    for (let i = 0; i < 2; i++) state = nextQuestion(submitAnswer(state, 'x', RIGHT));
    expect(doneCount(state)).toBe(3);
    expect(currentItem(state)?.wordId).toBe('a');
    state = submitAnswer(state, 'x', RIGHT);
    expect(state.answered?.retry).toBe(true);
    expect(doneCount(state)).toBe(3);
    expect(retriesWaiting(state)).toBe(0);
  });

  it('answering twice, or moving on without an answer, changes nothing', () => {
    const asked = start('a', 'b');
    expect(nextQuestion(asked)).toBe(asked);
    const once = submitAnswer(asked, 'x', WRONG);
    expect(submitAnswer(once, 'y', RIGHT)).toBe(once);
    expect(once.items[0]).toMatchObject({ attempts: 1, first: 'wrong' });
  });

  it('the summary keeps first tries apart from what repeats fixed', () => {
    const { state } = play(start('good', 'hint', 'fixed', 'stuck'), (id, attempt) => {
      if (id === 'good') return 'right';
      if (id === 'hint') return attempt === 0 ? 'hinted' : 'right';
      if (id === 'fixed') return attempt === 0 ? 'wrong' : 'right';
      return 'wrong';
    });
    const summary = summarize(state);
    expect(summary).toMatchObject({ total: 4, firstClean: 1, firstHinted: 1, firstWrong: 2, recovered: 2, unresolved: 1 });
    expect(summary.repeats).toBeGreaterThanOrEqual(4);
    expect(summary.toReview.map((item) => item.wordId).sort()).toEqual(['fixed', 'hint', 'stuck']);
  });

  it('a clean question asked again only as a spacer, then missed, is not hidden', () => {
    const { state } = play(start('a', 'b'), (id, attempt) => (id === 'b' && attempt === 0 ? 'wrong' : id === 'a' && attempt >= 1 ? 'wrong' : 'right'));
    expect(summarize(state)).toMatchObject({ firstClean: 1, unresolved: 1 });
    expect(summarize(state).toReview.map((item) => item.wordId)).toContain('a');
  });
});

describe('saved rounds', () => {
  const active = (...ids: string[]) => new Set(ids);

  it('survives a trip through JSON', () => {
    const state = submitAnswer(start('a', 'b', 'c'), 'x', WRONG);
    const revived = reviveSession(JSON.parse(JSON.stringify(state)), active('a', 'b', 'c'));
    expect(revived).toEqual(state);
  });

  it('a word deleted since then is gone, and the rest keep their progress', () => {
    const state = nextQuestion(submitAnswer(start('a', 'b', 'c'), 'x', WRONG));
    const revived = reviveSession(JSON.parse(JSON.stringify(state)), active('b', 'c'))!;
    expect(revived.items.map((item) => item.wordId)).toEqual(['b', 'c']);
    expect(currentItem(revived)?.wordId).toBe('b');
    const { asked } = play(revived, () => 'right');
    expect(asked).not.toContain('a');
  });

  it('deleting the word on screen clears its answer as well', () => {
    const state = dropWord(markHintUsed(submitAnswer(start('a', 'b'), 'x', WRONG)), 'a');
    expect(state.answered).toBeNull();
    expect(state).toMatchObject({ hinted: false, hints: 0 });
    expect(currentItem(state)?.wordId).toBe('b');
  });

  it('nothing is left when every word is gone, and damaged data is refused', () => {
    expect(reviveSession(JSON.parse(JSON.stringify(start('a'))), active())).toBeNull();
    for (const bad of [null, 'x', {}, { id: 's', items: 'no', queue: [], settings }, { id: 's', items: [{ wordId: 'a', track: 'x', attempts: 0, first: null, last: null }], queue: [0], settings }, { id: 's', items: [], queue: [4], settings }]) {
      expect(reviveSession(bad, active('a'))).toBeNull();
    }
  });
});

const makeWord = (id: string, article: Article | null = null, favorite = false): SelectableWord => ({ id, language: 'de', term: id, article, meanings: [`${id} tr`], favoritedAt: favorite ? 1 : null });
const sequence = (seed = 7) => {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return value / 2147483647;
  };
};

describe('modes', () => {
  const noun = makeWord('noun', 'der');
  const verb = makeWord('verb');

  it('each mode offers only what a word can honestly be asked', () => {
    expect(tracksFor(noun, 'to_word')).toEqual(['to_word']);
    expect(tracksFor(noun, 'to_meaning')).toEqual(['to_meaning']);
    expect(tracksFor(noun, 'article')).toEqual(['article']);
    expect(tracksFor(verb, 'article')).toEqual([]);
    expect(tracksFor(noun, 'mixed')).toEqual(['to_word', 'to_meaning', 'article']);
    expect(tracksFor(verb, 'mixed')).toEqual(['to_word', 'to_meaning']);
  });

  it('a disputed article is not asked about, while the word itself still can be', () => {
    const doubt = { article: true, offers: [] };
    expect(tracksFor(noun, 'article', doubt)).toEqual([]);
    expect(tracksFor(noun, 'mixed', doubt)).toEqual(['to_word', 'to_meaning']);
  });

  it('article rounds leave out words with no article', () => {
    const items = buildRound({ words: [noun, verb, makeWord('n2', 'die')], mode: 'article', count: null, history: [], doubtOf: () => ({ article: false, offers: [] }), random: sequence() });
    expect(items.map((item) => item.wordId).sort()).toEqual(['n2', 'noun']);
    expect(items.every((item) => item.track === 'article')).toBe(true);
  });

  it('mixed rounds keep the question types within one of each other, and ask each word once', () => {
    const words = Array.from({ length: 30 }, (_, i) => makeWord(`w${i}`, i % 3 === 0 ? null : 'das'));
    for (const seed of [3, 11, 29]) {
      const items = buildRound({ words, mode: 'mixed', count: 30, history: [], doubtOf: () => ({ article: false, offers: [] }), random: sequence(seed) });
      expect(new Set(items.map((item) => item.wordId)).size).toBe(30);
      const counts = (['to_word', 'to_meaning', 'article'] as const).map((track) => items.filter((item) => item.track === track).length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }
  });

  it.each<PracticeMode>(['to_word', 'to_meaning', 'article', 'mixed'])('%s rounds respect the count and use real words only', (mode) => {
    const words = Array.from({ length: 12 }, (_, i) => makeWord(`w${i}`, 'der'));
    const items = buildRound({ words, mode, count: 5, history: [], doubtOf: () => ({ article: false, offers: [] }), random: sequence() });
    expect(items).toHaveLength(5);
    for (const item of items) expect(words.some((word) => word.id === item.wordId)).toBe(true);
  });

  it('rounds work through everything before repeating, and there is no limit on them', () => {
    const words = Array.from({ length: 9 }, (_, i) => makeWord(`w${i}`));
    const history: HistoryEntry[] = [];
    const seen: string[][] = [];
    for (let run = 0; run < 3; run++) {
      const items = buildRound({ words, mode: 'to_word', count: 3, history, doubtOf: () => ({ article: false, offers: [] }), random: sequence(run + 1) });
      seen.push(items.map((item) => item.wordId));
      for (const item of items) history.push({ wordId: item.wordId, track: item.track as Track, at: history.length + 1, result: 'correct' });
    }
    expect(new Set(seen.flat()).size).toBe(9);
    for (let run = 0; run < 50; run++) expect(buildRound({ words, mode: 'to_word', count: 3, history, doubtOf: () => ({ article: false, offers: [] }), random: sequence(run + 1) })).toHaveLength(3);
  });

  it('a new round does not open with the question that just ended the last one', () => {
    const words = [makeWord('a'), makeWord('b')];
    for (let seed = 1; seed < 30; seed++) {
      const items = buildRound({ words, mode: 'to_word', count: null, history: [], doubtOf: () => ({ article: false, offers: [] }), random: sequence(seed), lastAsked: { wordId: 'a', track: 'to_word' } });
      expect(items[0]!.wordId).toBe('b');
    }
  });
});

describe('scope', () => {
  const words = [makeWord('a', null, true), makeWord('b'), makeWord('c'), makeWord('d')];
  const members = [{ collectionId: 'g1', wordId: 'b' }, { collectionId: 'g2', wordId: 'b' }, { collectionId: 'g2', wordId: 'c' }, { collectionId: 'g1', wordId: 'gone' }];
  const ids = (scope: Parameters<typeof wordsInScope>[1], difficult: ReadonlySet<string> = new Set()) => wordsInScope(words, scope, members, difficult).map((word) => word.id);
  const none = { all: false, favorites: false, difficult: false, collectionIds: [] as string[] };

  it('all means all', () => {
    expect(ids(ALL_WORDS)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('a word in two chosen collections appears once', () => {
    expect(ids({ ...none, collectionIds: ['g1', 'g2'] })).toEqual(['b', 'c']);
  });
  it('favorites and difficult words join what else is chosen', () => {
    expect(ids({ ...none, favorites: true })).toEqual(['a']);
    expect(ids({ ...none, difficult: true }, new Set(['d']))).toEqual(['d']);
    expect(ids({ ...none, favorites: true, difficult: true, collectionIds: ['g2'] }, new Set(['d']))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('a member that is not an active word never appears', () => {
    expect(ids({ ...none, collectionIds: ['g1'] })).not.toContain('gone');
  });
});

describe('difficult words', () => {
  const entry = (wordId: string, result: HistoryEntry['result'], hinted = false, retry = false): HistoryEntry => ({ wordId, track: 'to_word', at: 1, result, hinted, retry });

  it('there is no difficulty information without history', () => {
    expect(findDifficult([]).size).toBe(0);
  });
  it('the latest try being wrong or hinted makes a word difficult', () => {
    expect(findDifficult([entry('a', 'correct'), entry('a', 'wrong')]).has('a')).toBe(true);
    expect(findDifficult([entry('b', 'correct', true)]).has('b')).toBe(true);
  });
  it('a synonym alone is a miss, while another meaning of the word is not, and slips count as they did', () => {
    const word = (id: string, term: string, meanings: string[]): AnswerWord => ({ id, language: 'de', term, article: 'das', meanings });
    const haus = word('haus', 'Haus', ['ev', 'konut']);
    const library = [haus, word('heim', 'Heim', ['ev'])];
    const after = (track: Track, typed: string) => {
      const { result } = evaluateAnswer(haus, track, typed, { library });
      return [result, findDifficult([entry('haus', result)]).has('haus')];
    };
    expect(after('to_word', 'das Heim')).toEqual(['also_valid', true]);
    expect(after('to_word', 'das Haus')).toEqual(['correct', false]);
    expect(after('to_meaning', 'konut')).toEqual(['correct', false]);
    expect(after('to_meaning', 'Konut')).toEqual(['correct', false]);
    expect(after('to_meaning', 'konutt')).toEqual(['typo', true]);
    // Like any one miss, the word itself makes it good.
    expect(findDifficult([entry('haus', 'also_valid'), entry('haus', 'correct')]).size).toBe(0);
  });
  it('a clean answer clears one miss but not two', () => {
    expect(findDifficult([entry('a', 'wrong'), entry('a', 'correct')]).has('a')).toBe(false);
    expect(findDifficult([entry('a', 'wrong'), entry('a', 'typo'), entry('a', 'correct')]).has('a')).toBe(true);
  });
  it('old misses fall out of the window', () => {
    expect(findDifficult([entry('a', 'wrong'), entry('a', 'wrong'), ...Array.from({ length: 5 }, () => entry('a', 'correct'))]).has('a')).toBe(false);
  });
  it('a repeat in a session does not count either way', () => {
    expect(findDifficult([entry('a', 'correct'), entry('a', 'wrong', false, true)]).has('a')).toBe(false);
    expect(findDifficult([entry('a', 'wrong'), entry('a', 'correct', false, true)]).has('a')).toBe(true);
  });
});

describe('dictionary warnings', () => {
  it('a missing article is not a doubt about what the word teaches', () => {
    expect(questionableIssues([{ code: 'article_missing', suggestions: [] }])).toEqual([]);
    expect(questionableIssues([{ code: 'article_wrong', suggestions: [] }, { code: 'spelling', suggestions: [] }])).toHaveLength(2);
  });
  it('only article warnings take the article out of a question', () => {
    expect(doubtFrom([]).article).toBe(false);
    expect(doubtFrom([{ code: 'spelling', suggestions: [{ term: 'x', article: null }] }])).toEqual({ article: false, offers: [{ term: 'x', article: null }] });
    for (const code of ['article_wrong', 'article_sense', 'not_a_noun'] as const) expect(doubtFrom([{ code, suggestions: [] }]).article).toBe(true);
  });
});
