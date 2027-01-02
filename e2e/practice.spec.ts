import { type Page } from '@playwright/test';
import { DICTIONARY_LOAD, expect, pageErrors, test } from './fixtures';
import { deleteRows, readTable, withIds, wordRecord, writeTables } from './library';
import { accessibilityProblems, setTextSize } from './layout';
import { t } from '../src/i18n/strings';

interface Seed {
  id: string;
  term: string;
  article: 'der' | 'die' | 'das' | null;
  meanings: string[];
  favorite?: boolean;
}

const WORDS: readonly Seed[] = [
  { id: 'apfel', term: 'Apfel', article: 'der', meanings: ['elma'], favorite: true },
  { id: 'tuer', term: 'Tür', article: 'die', meanings: ['kapı'] },
  { id: 'haus', term: 'Haus', article: 'das', meanings: ['ev'] },
  { id: 'danke', term: 'danke', article: null, meanings: ['teşekkürler'] },
  { id: 'was', term: 'Was?', article: null, meanings: ['ne?'] },
  { id: 'urlaub', term: 'Urlaub', article: 'der', meanings: ['tatil (tatile çıkmak vb.)'] },
];

const toRecord = (word: Seed) => wordRecord(word.id, word.term, word.article, word.meanings, { favoritedAt: word.favorite ? 1 : null });

const CARD = { wordId: 'apfel', track: 'to_word', fsrs: { stability: 3, difficulty: 5, dueAt: 9_999_999_999_999, lastReviewAt: 1000, lastReviewDay: 0, state: 2, learningStep: 0 }, schedulerVersion: 'vosli-v1/FSRS-6/ts-fsrs@6.0.0' };

/** Stores data the way the app does, then opens practice fresh. */
async function seed(page: Page, words: readonly Seed[] = WORDS, extra: Record<string, unknown[]> = {}) {
  await page.goto('./#/');
  await expect(page.locator('h1')).toBeVisible();
  await writeTables(page, { words: words.map(toRecord), ...extra });
  await page.goto('./#/practice');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.practice.title);
}

const logs = async (page: Page) => (await readTable(page, 'reviewLogs')) as { wordId: string; track: string; result: string; hinted?: boolean; retry?: boolean; mode: string }[];

const pick = (page: Page, name: string) => page.locator('.segmented label').filter({ hasText: new RegExp(`^${name}$`) }).click();
const startButton = (page: Page) => page.getByRole('button', { name: t.practice.start });
const start = async (page: Page, mode?: string, count?: string) => {
  if (mode) await pick(page, mode);
  if (count) await pick(page, count);
  await startButton(page).click();
  await expect(page.getByTestId('practice-question')).toBeVisible();
};
const question = (page: Page) => page.getByTestId('practice-question').innerText();
const field = (page: Page) => page.getByLabel(t.practice.answerLabel);
const action = (page: Page) => page.getByTestId('practice-action');
const feedback = (page: Page) => page.getByTestId('practice-feedback');

/** Answers from the seed, whichever word came up. */
function rightAnswer(prompt: string, cue: string, words: readonly Seed[] = WORDS): string {
  const hit = words.find((word) => word.meanings.join(', ') === prompt || word.term === prompt || `${word.article} ${word.term}` === prompt);
  if (!hit) throw new Error(`No seed word for ${prompt}`);
  if (cue.includes(t.practice.articleCue)) return hit.article!;
  if (cue.includes(t.lang.de.cue.to_meaning)) return hit.meanings[0]!;
  return hit.article ? `${hit.article} ${hit.term}` : hit.term;
}
const answerRight = async (page: Page, words: readonly Seed[] = WORDS) => {
  await field(page).fill(rightAnswer(await question(page), await page.getByTestId('practice-cue').innerText(), words));
  await page.keyboard.press('Enter');
  await expect(feedback(page)).toBeVisible();
};
/** Moves on, and waits until the feedback has really gone. */
const nextByButton = async (page: Page) => {
  await action(page).click();
  await expect(feedback(page)).toHaveCount(0);
};

test.describe('setup', () => {
  test('nothing to practice leads to adding words', async ({ page }) => {
    await page.goto('./#/practice');
    await page.reload();
    await expect(page.getByText(t.practice.emptyTitle)).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: t.nav.import })).toBeVisible();
    await expect(startButton(page)).toHaveCount(0);
  });

  test('offers four modes, counts what would be asked, and adds no info area', async ({ page }) => {
    await seed(page);
    await expect(page.getByTestId('practice-blocked')).toHaveCount(0);
    await expect(page.locator('.practice-start')).toHaveText(t.practice.start);
    for (const mode of [...Object.values(t.lang.de.directions), ...Object.values(t.practice.modes)]) await expect(page.getByRole('radio', { name: mode })).toBeVisible();
    await expect(startButton(page)).toHaveAttribute('data-questions', '6');
    await pick(page, t.practice.modes.article);
    await expect(startButton(page)).toHaveAttribute('data-questions', '4');
  });

  test('scope joins what is chosen, counts a shared word once, and never includes a membership whose word is gone', async ({ page }) => {
    await seed(page, WORDS, {
      collections: [{ id: 'g1', kind: 'pdf', name: 'bolum-1.pdf', position: 0, sourceId: null, createdAt: 1 }, { id: 'g2', kind: 'custom', name: 'Listem', position: 1, sourceId: null, createdAt: 1 }],
      collectionMembers: [{ collectionId: 'g1', wordId: 'apfel', addedAt: 1 }, { collectionId: 'g1', wordId: 'gone', addedAt: 1 }, { collectionId: 'g2', wordId: 'apfel', addedAt: 1 }, { collectionId: 'g2', wordId: 'haus', addedAt: 1 }],
    });
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) })).toBeChecked();
    await page.getByRole('checkbox', { name: /bolum-1/ }).check();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) })).not.toBeChecked();
    await expect(startButton(page)).toHaveAttribute('data-questions', '1');
    await page.getByRole('checkbox', { name: /Listem/ }).check();
    await expect(startButton(page)).toHaveAttribute('data-questions', '2');
    await page.getByRole('checkbox', { name: new RegExp(t.practice.favorites) }).check();
    await expect(startButton(page)).toHaveAttribute('data-questions', '2');

    await startButton(page).click();
    const seen = new Set<string>();
    for (let i = 0; i < 2; i++) {
      seen.add(await question(page));
      await answerRight(page);
      await nextByButton(page);
    }
    expect([...seen].sort()).toEqual(['elma', 'ev']);
    await expect(page.getByTestId('practice-summary')).toBeVisible();
  });

  test('spacing matches Settings: 8 under a label, 24 between sections', async ({ page }) => {
    await seed(page);
    const gaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.setup-group')].slice(0, 2).map((group) => ({ group: group.getBoundingClientRect(), label: group.querySelector('legend')!.getBoundingClientRect(), body: group.querySelector('.segmented, .list')!.getBoundingClientRect() }));
      return { under: boxes[0]!.body.top - boxes[0]!.label.bottom, between: boxes[1]!.group.top - boxes[0]!.group.bottom };
    });
    expect(gaps.under).toBeCloseTo(8, 0);
    expect(gaps.between).toBeCloseTo(24, 0);
  });

  test('turning everything off returns to all words', async ({ page }) => {
    await seed(page);
    const favorites = page.getByRole('checkbox', { name: new RegExp(t.practice.favorites) });
    await favorites.check();
    await expect(startButton(page)).toHaveAttribute('data-questions', '1');
    await favorites.uncheck();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) })).toBeChecked();
    await page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) }).click();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) })).toBeChecked();
  });

  test('difficult words become available once history shows some', async ({ page }) => {
    await seed(page);
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.difficult) })).toBeDisabled();
    await seed(page, WORDS, { reviewLogs: [{ id: 'log-1', mode: 'practice', wordId: 'tuer', track: 'to_word', at: 5, result: 'wrong' }] });
    const difficult = page.getByRole('checkbox', { name: new RegExp(t.practice.difficult) });
    await expect(difficult).toBeEnabled();
    await difficult.check();
    await expect(startButton(page)).toHaveAttribute('data-questions', '1');
  });

  test.describe('when no difficult word is left', () => {
    const MISSED = { reviewLogs: [{ id: 'log-1', mode: 'practice', wordId: 'tuer', track: 'to_word', at: 5, result: 'wrong' }] };
    const row = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(name) });
    const usable = async (page: Page) => {
      await expect(row(page, t.practice.difficult)).toBeDisabled();
      await expect(row(page, t.practice.difficult)).not.toBeChecked();
      await expect(row(page, t.practice.allWords)).toBeChecked();
      await expect(page.getByTestId('practice-blocked')).toHaveCount(0);
      await start(page);
    };

    for (const next of [t.practice.anotherRound, t.practice.changeSettings]) {
      test(`the choice goes back to all words after the round: ${next}`, async ({ page }) => {
        await seed(page, WORDS, MISSED);
        await row(page, t.practice.difficult).check();
        await start(page, t.lang.de.directions.to_word);
        await answerRight(page);
        await action(page).click();
        await page.getByRole('button', { name: next }).click();
        await usable(page);
      });
    }

    test('a saved choice is let go for good, and one press starts', async ({ page }) => {
      const save = (scope: object) => page.evaluate((value) => localStorage.setItem('vosli.practice-settings.de', JSON.stringify({ mode: 'to_word', count: 10, scope: value, includeFlagged: false })), { all: false, favorites: false, difficult: true, collectionIds: [], ...scope });
      await seed(page);
      await save({});
      await page.reload();
      await usable(page);
      // What else was chosen stays chosen.
      await page.evaluate(() => sessionStorage.clear());
      await save({ favorites: true });
      await page.reload();
      await expect(row(page, t.practice.favorites)).toBeChecked();
      await expect(row(page, t.practice.difficult)).not.toBeChecked();
      await expect(row(page, t.practice.allWords)).not.toBeChecked();
      // Difficult words that turn up later do not bring the old choice back.
      await seed(page, WORDS, MISSED);
      await expect(row(page, t.practice.difficult)).toBeEnabled();
      await expect(row(page, t.practice.difficult)).not.toBeChecked();
    });
  });

  test('a selection with nothing to ask explains itself and cannot start', async ({ page }) => {
    await seed(page, WORDS.filter((word) => word.article === null));
    await pick(page, t.practice.modes.article);
    await expect(page.getByTestId('practice-blocked')).toHaveText(t.practice.noArticles);
    await expect(startButton(page)).toBeDisabled();
  });

  test('remembers the last choices', async ({ page }) => {
    await seed(page);
    await pick(page, t.lang.de.directions.to_meaning);
    await pick(page, '50');
    await page.reload();
    await expect(page.getByRole('radio', { name: t.lang.de.directions.to_meaning })).toBeChecked();
    await expect(page.getByRole('radio', { name: '50' })).toBeChecked();
  });
});

test.describe('questions and answers', () => {
  test('Turkish to German: requires the article, and Enter moves everything along', { tag: '@smoke' }, async ({ page }) => {
    await seed(page, [WORDS[0]!, WORDS[1]!]);
    await start(page, t.lang.de.directions.to_word);
    await expect(field(page)).toBeFocused();
    // A phone must not rewrite or capitalize German.
    await expect(field(page)).toHaveAttribute('autocapitalize', 'off');
    expect(await field(page).evaluate((el: HTMLInputElement) => (el as unknown as { autocorrect?: boolean }).autocorrect === true || el.getAttribute('autocorrect') === 'on')).toBe(false);
    await expect(page.getByTestId('practice-cue')).toHaveText(t.lang.de.cue.to_word_noun);
    // A heading of its own, apart from Smart Review, and the question in full for a screen reader.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.practice.title);
    await expect(page.getByTestId('practice-announcement')).toHaveText(`${t.lang.de.ask.to_word_noun} ${await question(page)}`);
    const target = (await question(page)) === 'elma' ? WORDS[0]! : WORDS[1]!;

    await field(page).fill(target.term);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.reasons.article_missing);
    await expect(page.getByTestId('practice-answer-shown')).toContainText(`${target.article} ${target.term}`);
    await expect(page.getByTestId('practice-announcement')).toContainText(t.practice.reasons.article_missing);
    await expect(field(page)).toBeFocused();

    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue('');
    await expect(field(page)).toBeFocused();
  });

  test('German to Turkish: an alternative meaning and an explanation both work', async ({ page }) => {
    const words: Seed[] = [{ id: 'reis', term: 'Reis', article: 'der', meanings: ['pirinç', 'pilav'] }, WORDS[5]!];
    await seed(page, words);
    await start(page, t.lang.de.directions.to_meaning);
    await expect(page.getByTestId('practice-cue')).toHaveText(t.lang.de.cue.to_meaning);
    for (let i = 0; i < 2; i++) {
      const prompt = await question(page);
      await field(page).fill(prompt.includes('Reis') ? 'pilav' : 'tatil');
      await page.keyboard.press('Enter');
      await expect(feedback(page)).toContainText(t.practice.correct);
      if (prompt.includes('Reis')) await expect(feedback(page)).toContainText('pirinç');
      await nextByButton(page);
    }
    await expect(page.getByTestId('practice-score')).toHaveText('2 / 2');
  });

  test('article mode leaves out words with no article, shows the meaning, and answers by button or by typing', async ({ page }) => {
    await seed(page);
    await start(page, t.practice.modes.article);
    const asked: string[] = [];
    for (let i = 0; i < 4; i++) {
      const prompt = await question(page);
      asked.push(prompt);
      await expect(page.getByTestId('practice-detail')).toBeVisible();
      // Nothing says which language a meaning is in, so none is claimed.
      await expect(page.getByTestId('practice-detail')).not.toHaveAttribute('lang');
      await expect(page.getByRole('button', { name: t.practice.hint })).toHaveCount(0);
      await expect(page.getByRole('button', { name: t.practice.insert('ä') })).toHaveCount(0);
      const article = WORDS.find((word) => word.term === prompt)!.article!;
      if (i % 2) {
        await field(page).fill(article);
        await page.keyboard.press('Enter');
      } else {
        await page.getByRole('group', { name: t.practice.articles }).getByRole('button', { name: article, exact: true }).click();
      }
      await expect(feedback(page)).toContainText(t.practice.correct);
      await nextByButton(page);
    }
    expect(asked.sort()).toEqual(['Apfel', 'Haus', 'Tür', 'Urlaub']);
    const history = await logs(page);
    expect(new Set(history.map((log) => log.track))).toEqual(new Set(['article']));
  });

  test('mixed mode asks each word once, with more than one kind of question', async ({ page }) => {
    await seed(page);
    await start(page, t.practice.modes.mixed);
    for (let i = 0; i < WORDS.length; i++) {
      await answerRight(page);
      await nextByButton(page);
    }
    await expect(page.getByTestId('practice-score')).toHaveText('6 / 6');
    const history = await logs(page);
    expect(new Set(history.map((log) => log.wordId)).size).toBe(6);
    expect(new Set(history.map((log) => log.track)).size).toBeGreaterThan(1);
  });

  test('Was? is answered without the question mark', async ({ page }) => {
    await seed(page, [WORDS[4]!]);
    await start(page, t.lang.de.directions.to_word);
    await field(page).fill('was');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.correct);
  });

  test('a wrong noun article is not accepted, and a close spelling is called close', async ({ page }) => {
    await seed(page, [WORDS[0]!, WORDS[2]!]);
    await start(page, t.lang.de.directions.to_word);
    const first = (await question(page)) === 'elma';
    await field(page).fill(first ? 'die Apfel' : 'die Haus');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.reasons.article_wrong);
    await nextByButton(page);
    await field(page).fill(first ? 'das Hauss' : 'der Apfell');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.reasons.typo);
  });

  test('showing the answer is one press and counts as missed, and an empty Enter does nothing', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await start(page);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    await expect(action(page)).toHaveText(t.practice.check);
    await expect(action(page)).toBeDisabled();
    await field(page).fill('x');
    await expect(action(page)).toBeEnabled();
    await field(page).fill('');
    await page.getByTestId('practice-reveal').click();
    await expect(feedback(page)).toContainText(t.practice.revealed);
    await expect(page.getByTestId('practice-answer-shown')).toBeVisible();
    await expect(page.getByTestId('practice-reveal')).toHaveCount(0);
    expect(await logs(page)).toHaveLength(1);
    expect((await logs(page))[0]).toMatchObject({ result: 'wrong' });
    await expect(page.getByTestId('practice-count')).toContainText('+1');
  });

  test('a held or doubled Enter cannot skip the feedback', async ({ page }) => {
    await seed(page, WORDS.slice(0, 3));
    await start(page);
    await field(page).fill('x');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toBeVisible();
    await expect(page.getByTestId('practice-count')).toContainText('1 / 3');
    expect(await logs(page)).toHaveLength(1);
  });
});

test.describe('German letters', () => {
  const start2 = async (page: Page) => {
    await seed(page, [WORDS[1]!]);
    await start(page, t.lang.de.directions.to_word);
  };

  test('insert at the cursor, replace a selection, and keep the focus', async ({ page }) => {
    await start2(page);
    await field(page).fill('die Tr');
    await field(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
    await page.getByRole('button', { name: t.practice.insert('ü') }).click();
    await expect(field(page)).toHaveValue('die Tür');
    await expect(field(page)).toBeFocused();
    expect(await field(page).evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(6);

    await field(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 6));
    await page.getByRole('button', { name: t.practice.insert('ß') }).click();
    await expect(field(page)).toHaveValue('die ßr');
    expect(await field(page).evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(5);
  });

  test('a noun starts with a capital, even after the article, and typing carries on from there', async ({ page }) => {
    await start2(page);
    await field(page).fill('die ');
    await page.getByRole('button', { name: t.practice.insert('ü') }).click();
    await expect(field(page)).toHaveValue('die Ü');
    await page.keyboard.type('r');
    await expect(field(page)).toHaveValue('die Ür');
  });

  test('are not offered when the answer is Turkish', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await start(page, t.lang.de.directions.to_meaning);
    await expect(page.getByRole('button', { name: t.practice.insert('ä') })).toHaveCount(0);
  });
});

test.describe('hints', () => {
  test('show a first letter, stay with that attempt, and are saved with it', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await start(page, t.lang.de.directions.to_word);
    const apfelFirst = (await question(page)) === 'elma';
    await page.getByRole('button', { name: t.practice.hint }).click();
    await expect(page.getByTestId('practice-hint')).toHaveText(t.practice.hintShown(apfelFirst ? 'A••••' : 'T••'));
    await expect(field(page)).toHaveValue('');
    await expect(field(page)).toBeFocused();
    await expect(page.getByTestId('practice-announcement')).toHaveText(t.practice.hintSpoken(apfelFirst ? 'A…' : 'T…', apfelFirst ? 5 : 3));

    await field(page).fill(apfelFirst ? 'der Apfel' : 'die Tür');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.correctHinted);
    expect((await logs(page))[0]).toMatchObject({ hinted: true, result: 'correct' });

    await nextByButton(page);
    await expect(page.getByRole('button', { name: t.practice.hint })).toBeVisible();
    await expect(page.getByTestId('practice-hint')).toHaveCount(0);
  });

  test('each press shows more of a long answer, without moving focus, and never all of it', async ({ page, isMobile }) => {
    await seed(page, [{ id: 'schmetterling', term: 'Schmetterling', article: 'der', meanings: ['kelebek'] }, WORDS[2]!]);
    await start(page, t.lang.de.directions.to_word);
    if ((await question(page)) !== 'kelebek') {
      await field(page).fill('das Haus');
      await page.keyboard.press('Enter');
      await nextByButton(page);
    }
    await expect(page.getByTestId('practice-question')).toHaveText('kelebek');
    const hint = page.getByRole('button', { name: t.practice.hint });
    const shown = page.getByTestId('practice-hint');
    const box = await hint.boundingBox();

    await hint.click();
    await expect(shown).toHaveText(t.practice.hintShown('S••••••••••••'));
    await expect(field(page)).toBeFocused();
    // The same button, in the same place, gives the next stage.
    expect((await hint.boundingBox())?.x).toBeCloseTo(box!.x, 0);
    if (!isMobile) {
      await hint.focus();
      await page.keyboard.press('Enter');
      await expect(shown).toHaveText(t.practice.hintShown('Sch••••••••••'));
      await expect(hint).toBeFocused();
      await page.keyboard.press('Enter');
    } else {
      await hint.click();
      await expect(shown).toHaveText(t.practice.hintShown('Sch••••••••••'));
      await hint.click();
    }
    await expect(shown).toHaveText(t.practice.hintShown('Schmetter••••'));
    await expect(page.getByTestId('practice-announcement')).toHaveText(t.practice.hintSpoken('Schmetter…', 13));
    // Nothing more to give: the hint stays as text, and focus is back in the answer.
    await expect(hint).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(page.getByTestId('practice-announcement')).not.toContainText('•');

    await field(page).fill('der Schmetterling');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.correctHinted);
    expect((await logs(page)).at(-1)).toMatchObject({ wordId: 'schmetterling', hinted: true, result: 'correct' });
    await nextByButton(page);
    await expect(shown).toHaveCount(0);
  });

  test('stages survive a reload of the same question', async ({ page }) => {
    await seed(page, [{ id: 'schmetterling', term: 'Schmetterling', article: 'der', meanings: ['kelebek'] }]);
    await start(page, t.lang.de.directions.to_word);
    await page.getByRole('button', { name: t.practice.hint }).click();
    await page.getByRole('button', { name: t.practice.hint }).click();
    await page.reload();
    await expect(page.getByTestId('practice-hint')).toHaveText(t.practice.hintShown('Sch••••••••••'));
  });

  test('a correct answer after a hint is asked again and is not counted as a clean first try', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await start(page, t.lang.de.directions.to_word);
    await page.getByRole('button', { name: t.practice.hint }).click();
    await answerRight(page);
    await nextByButton(page);
    await answerRight(page);
    await nextByButton(page);
    await expect(page.getByTestId('practice-cue')).toContainText(t.practice.retry);
    await answerRight(page);
    await nextByButton(page);
    await expect(page.getByTestId('practice-score')).toHaveText('1 / 2');
    await expect(page.getByTestId('practice-summary')).toContainText(t.practice.firstHinted);
  });
});

test.describe('retries and progress', () => {
  test('a wrong answer returns after other questions, is marked, and does not move the progress', async ({ page }) => {
    await seed(page, WORDS.slice(0, 3));
    await start(page, t.lang.de.directions.to_word);
    const missed = await question(page);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('practice-count')).toContainText('1 / 3');
    await expect(page.getByTestId('practice-count')).toContainText('+1');
    await nextByButton(page);
    expect(await question(page)).not.toBe(missed);

    await answerRight(page);
    await nextByButton(page);
    await answerRight(page);
    await expect(page.getByTestId('practice-count')).toContainText('3 / 3');
    await nextByButton(page);

    expect(await question(page)).toBe(missed);
    await expect(page.getByTestId('practice-cue')).toContainText(t.practice.retry);
    await answerRight(page);
    await expect(page.getByTestId('practice-count')).toContainText('3 / 3');
    await expect(action(page)).toHaveText(t.practice.seeSummary);
    await nextByButton(page);

    await expect(page.getByTestId('practice-score')).toHaveText('2 / 3');
    await expect(page.getByTestId('practice-summary')).toContainText(t.practice.firstWrong);
    await expect(page.getByTestId('practice-summary')).toContainText(t.practice.recovered);

    const history = await logs(page);
    expect(history).toHaveLength(4);
    expect(history.filter((log) => log.retry === true)).toHaveLength(1);
    expect(history.every((log) => log.mode === 'practice')).toBe(true);
    for (const log of history) expect(log).not.toHaveProperty('sessionId');
  });

  test('one word alone still works, wrong or right, and is never repeated straight away', async ({ page }) => {
    await seed(page, [WORDS[0]!]);
    await start(page, t.lang.de.directions.to_word);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    await expect(action(page)).toHaveText(t.practice.seeSummary);
    await nextByButton(page);
    await expect(page.getByTestId('practice-score')).toHaveText('0 / 1');
    await page.getByRole('button', { name: t.practice.anotherRound }).click();
    await answerRight(page);
    await nextByButton(page);
    await expect(page.getByTestId('practice-score')).toHaveText('1 / 1');
  });

  test('answering wrong every time still ends the round', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await start(page, t.lang.de.directions.to_word);
    for (let i = 0; i < 6; i++) {
      await field(page).fill('yanlış');
      await page.keyboard.press('Enter');
      await nextByButton(page);
    }
    await expect(page.getByTestId('practice-summary')).toContainText(t.practice.unresolved);
    expect(await logs(page)).toHaveLength(6);
  });

  test('practice has no limit: round after round is open, and rounds move through different words', async ({ page }) => {
    await seed(page);
    await pick(page, t.lang.de.directions.to_word);
    await startButton(page).click();
    const asked: string[] = [];
    for (let round = 0; round < 6; round++) {
      await expect(page.getByTestId('practice-question')).toBeVisible();
      for (let i = 0; i < 6; i++) {
        if (round === 0) asked.push(await question(page));
        await answerRight(page);
        await nextByButton(page);
      }
      await expect(page.getByTestId('practice-summary')).toBeVisible();
      await page.getByRole('button', { name: t.practice.anotherRound }).click();
    }
    expect(new Set(asked).size).toBe(6);
    expect(await logs(page)).toHaveLength(36);
  });

  test('a chosen count sets the round, with no percentage shown', async ({ page }) => {
    const many: Seed[] = Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, term: `Wort${i}`, article: null, meanings: [`anlam${i}`] }));
    await seed(page, many);
    await start(page, t.lang.de.directions.to_word, '10');
    await expect(page.getByTestId('practice-count')).toContainText('0 / 10');
    for (let i = 0; i < 10; i++) {
      await answerRight(page, many);
      await nextByButton(page);
    }
    await expect(page.getByTestId('practice-summary')).toBeVisible();
    await expect(page.locator('main')).not.toContainText('%');
  });
});

test.describe('closing and coming back', () => {
  test('closing before any answer asks nothing', async ({ page }) => {
    await seed(page);
    await start(page);
    await page.getByRole('button', { name: t.common.close }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/#\/$/);
  });

  test('closing after answers asks first, and Keep going really keeps going', async ({ page }) => {
    await seed(page);
    await start(page);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: t.common.close }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(t.practice.closeBody);
    await dialog.getByRole('button', { name: t.practice.keepGoing }).click();
    await expect(dialog).toHaveCount(0);
    await expect(feedback(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(feedback(page)).toBeVisible();

    await page.getByRole('button', { name: t.common.close }).click();
    await dialog.getByRole('button', { name: t.practice.closeConfirm }).click();
    await expect(page).toHaveURL(/#\/$/);
    expect(await logs(page)).toHaveLength(1);

    await page.goto('./#/practice');
    await expect(startButton(page)).toBeVisible();
  });

  test('a reload continues from the same place and logs nothing twice', async ({ page }) => {
    await seed(page, WORDS.slice(0, 3));
    await start(page, t.lang.de.directions.to_word);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    const prompt = await question(page);
    await expect.poll(async () => (await logs(page)).length).toBe(1);
    await page.reload();
    await expect(feedback(page)).toBeVisible();
    expect(await question(page)).toBe(prompt);
    await expect(field(page)).toHaveValue('yanlış');
    await nextByButton(page);
    await page.reload();
    await expect(page.getByTestId('practice-question')).toBeVisible();
    await expect(page.getByTestId('practice-count')).toContainText('1 / 3');
    expect(await logs(page)).toHaveLength(1);
  });

  test('a word deleted during a round is never asked', async ({ page }) => {
    await seed(page, WORDS.slice(0, 3));
    await start(page, t.lang.de.directions.to_word);
    await answerRight(page);
    const asked = await question(page);
    const others = WORDS.slice(0, 3).filter((word) => word.meanings[0] !== asked).map((word) => word.id);
    await deleteRows(page, 'words', others);
    await nextByButton(page);
    await expect(page.getByTestId('practice-summary')).toBeVisible();
    expect(await logs(page)).toHaveLength(1);
  });

  test('from the summary: another round, only the missed words, or back to the choices', async ({ page }) => {
    await seed(page, WORDS.slice(0, 3));
    await start(page, t.lang.de.directions.to_word);
    const missed = await question(page);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    await nextByButton(page);
    for (let i = 0; i < 3; i++) {
      await answerRight(page);
      await nextByButton(page);
    }
    await page.getByRole('button', { name: t.practice.missedRound }).click();
    await expect(page.getByTestId('practice-count')).toContainText('0 / 1');
    expect(await question(page)).toBe(missed);
    await answerRight(page);
    await nextByButton(page);
    await expect(page.getByTestId('practice-score')).toHaveText('1 / 1');
    await expect(page.getByRole('button', { name: t.practice.missedRound })).toHaveCount(0);
    await page.getByRole('button', { name: t.practice.changeSettings }).click();
    await expect(startButton(page)).toBeVisible();
    await expect(page.getByRole('radio', { name: t.lang.de.directions.to_word })).toBeChecked();
  });
});

test.describe('history and safety', () => {
  test('practice records history and changes no card, word or due date', { tag: '@smoke' }, async ({ page }) => {
    await seed(page, WORDS.slice(0, 2), { cards: [CARD] });
    const [cardsBefore, wordsBefore] = [await readTable(page, 'cards'), await readTable(page, 'words')];
    await start(page, t.lang.de.directions.to_word);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    await nextByButton(page);
    await answerRight(page);
    await nextByButton(page);
    await answerRight(page);
    await nextByButton(page);
    await expect(page.getByTestId('practice-summary')).toBeVisible();
    expect(await readTable(page, 'cards')).toEqual(cardsBefore);
    expect(await readTable(page, 'words')).toEqual(wordsBefore);
    const history = await logs(page);
    expect(history).toHaveLength(3);
    for (const log of history) {
      expect(log).not.toHaveProperty('grade');
      expect(log).not.toHaveProperty('day');
    }
  });

  test('a backup made after practice restores, with the history in it', async ({ page }) => {
    await seed(page, withIds(WORDS.slice(0, 2)));
    await start(page, t.lang.de.directions.to_word);
    await field(page).fill('yanlış');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await logs(page)).length).toBe(1);
    await page.getByRole('button', { name: t.common.close }).click();
    await page.getByRole('dialog').getByRole('button', { name: t.practice.closeConfirm }).click();

    await page.goto('./#/settings');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: t.settings.download }).click();
    const download = await downloading;
    const path = await download.path();
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(path, 'utf8');
    expect((JSON.parse(text) as { tables: { reviewLogs: { result: string }[] } }).tables.reviewLogs[0]!.result).toBe('wrong');
    // What was typed is never stored.
    expect(text).not.toContain('yanlış');

    await page.locator('input[type=file]').setInputFiles({ name: 'yedek.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await page.getByRole('dialog').getByRole('button', { name: t.restore.confirm }).click();
    await expect(page.getByText(t.restore.done)).toBeVisible();
    expect(await logs(page)).toHaveLength(1);
  });
});

test.describe('dictionary warnings', () => {
  const AUTOMAT: Seed = { id: 'automat', term: 'Geldautomat', article: 'das', meanings: ['bankamatik'] };
  const HUND: Seed = { id: 'hund', term: 'Hund', article: 'der', meanings: ['köpek'] };
  const UNKNOWN: Seed = { id: 'unknown', term: 'Xyzzyquark', article: 'der', meanings: ['bilinmeyen'] };
  const DISMISSED = [{ key: 'dictionaryDismissals', value: ['dict:de:article_wrong|das|Geldautomat'] }];

  test('a flagged word waits, and a word the dictionary does not know is still asked', async ({ page }) => {
    await seed(page, [AUTOMAT, HUND, UNKNOWN]);
    await expect(page.getByTestId('practice-flagged')).toContainText(t.practice.flaggedCount(1));
    await expect(startButton(page)).toHaveAttribute('data-questions', '2');
    await page.getByRole('checkbox', { name: t.practice.includeFlagged }).check();
    await expect(startButton(page)).toHaveAttribute('data-questions', '3');
  });

  test('the warning can be reviewed, and leads to the word', async ({ page }) => {
    await seed(page, [AUTOMAT, HUND]);
    await page.getByRole('button', { name: t.practice.reviewFlagged }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('das Geldautomat');
    await expect(dialog).toContainText(t.validation.issues.article_wrong);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(startButton(page)).toBeVisible();
    await page.getByRole('button', { name: t.practice.reviewFlagged }).click();
    await dialog.getByRole('link', { name: /Geldautomat/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.wordForm.editTitle);
  });

  test('when included, it is not taught as certain, and its article is not tested', async ({ page }) => {
    await seed(page, [AUTOMAT]);
    await page.getByRole('checkbox', { name: t.practice.includeFlagged }).check();
    await pick(page, t.practice.modes.article);
    await expect(startButton(page)).toBeDisabled();
    await pick(page, t.lang.de.directions.to_meaning);
    await start(page);
    expect(await question(page)).toBe('Geldautomat');
    await field(page).fill('bankamatik');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.correct);
    // Waits in the corner of the card, takes no room in the feedback, and leaves the session open on Escape.
    await expect(feedback(page).getByTestId('practice-caution')).toHaveCount(0);
    await expect(page.getByTestId('practice-announcement')).toContainText(t.practice.dictionaryCaution('der Geldautomat'));
    await page.getByRole('button', { name: t.practice.cautionLabel }).click();
    await expect(page.getByTestId('practice-caution')).toHaveText(t.practice.dictionaryCaution('der Geldautomat'));
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('practice-caution')).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await readTable(page, 'words')).toMatchObject([{ term: 'Geldautomat', article: 'das' }]);
  });

  test('a Turkish to German question accepts either form and says which is saved', async ({ page }) => {
    await seed(page, [AUTOMAT]);
    await page.getByRole('checkbox', { name: t.practice.includeFlagged }).check();
    await pick(page, t.lang.de.directions.to_word);
    await start(page);
    await expect(page.getByTestId('practice-cue')).toHaveText(t.lang.de.cue.to_word);
    await field(page).fill('der Geldautomat');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toContainText(t.practice.correct);
    await expect(feedback(page)).toContainText(`${t.practice.dictionaryNote}: das Geldautomat`);
  });

  test('an accepted warning is simply gone', async ({ page }) => {
    await seed(page, [AUTOMAT], { meta: DISMISSED });
    await expect(page.getByTestId('practice-flagged')).toHaveCount(0);
    await pick(page, t.practice.modes.article);
    await start(page);
    await page.getByRole('group', { name: t.practice.articles }).getByRole('button', { name: 'das', exact: true }).click();
    await expect(feedback(page)).toContainText(t.practice.correct);
    await expect(page.getByTestId('practice-caution')).toHaveCount(0);
  });
});

test.describe('keyboard and accessibility', () => {
  test('a whole question can be done from the keyboard, with focus going where it should', async ({ page, isMobile, browserName }) => {
    test.skip(isMobile, 'Desktop keyboard flow');
    await seed(page, [WORDS[1]!, WORDS[2]!]);
    await pick(page, t.lang.de.directions.to_word);
    await startButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(field(page)).toBeFocused();
    // The order is the field, the letters, the hint, then the action.
    await page.keyboard.type('die T');
    // Safari skips buttons on Tab by default, so there the button is focused directly.
    if (browserName === 'webkit') await page.getByRole('button', { name: t.practice.insert('ü') }).focus();
    else for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: t.practice.insert('ü') })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(/ü|Ü/);
    await field(page).fill('');
    await page.keyboard.type('x');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`setup, question, feedback, dialog and summary have no detectable problems in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript((value) => localStorage.setItem('vosli.theme', value), scheme);
      const scan = async (where: string) => {
        // A screen fading in has no final colors to measure yet.
        expect(await accessibilityProblems(page), where).toEqual([]);
      };
      await seed(page, [...WORDS.slice(0, 2), { id: 'automat', term: 'Geldautomat', article: 'das', meanings: ['bankamatik'] }], {
        collections: [{ id: 'g1', kind: 'pdf', name: 'bolum-1.pdf', position: 0, sourceId: null, createdAt: 1 }],
        collectionMembers: [{ collectionId: 'g1', wordId: 'apfel', addedAt: 1 }],
      });
      await expect(page.getByTestId('practice-flagged')).toBeVisible(DICTIONARY_LOAD);
      await page.evaluate(() => document.fonts.ready);
      // The Start bar is sticky, so a row can rest partly beneath it until scrolled. Measure the row in the open.
      await page.getByRole('checkbox', { name: t.practice.includeFlagged }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await scan('setup');
      await page.getByRole('checkbox', { name: t.practice.includeFlagged }).check();
      await pick(page, t.lang.de.directions.to_word);
      await start(page);
      await scan('question');
      await page.getByRole('button', { name: t.practice.hint }).click();
      await scan('hint');
      await field(page).fill('yanlış');
      await page.keyboard.press('Enter');
      await scan('wrong');
      await page.getByRole('button', { name: t.common.close }).click();
      await page.waitForTimeout(250);
      await scan('dialog');
      await page.getByRole('button', { name: t.practice.keepGoing }).click();
      await nextByButton(page);
      for (let i = 0; i < 3; i++) {
        const prompt = await question(page);
        const seed2 = [...WORDS.slice(0, 2), { id: 'automat', term: 'Geldautomat', article: 'das' as const, meanings: ['bankamatik'] }];
        await field(page).fill(rightAnswer(prompt, await page.getByTestId('practice-cue').innerText(), seed2));
        await page.keyboard.press('Enter');
        if (i === 0) await scan('correct');
        await nextByButton(page);
      }
      await expect(page.getByTestId('practice-summary')).toBeVisible();
      await scan('summary');
    });
  }
});

test.describe('layouts', () => {
  const LONG: Seed[] = [
    { id: 'long', term: 'Donaudampfschifffahrtsgesellschaft', article: 'die', meanings: ['Tuna buharlı gemi işletmeciliği şirketi (uzun bir açıklama burada duruyor)'] },
    { id: 'long2', term: 'Rindfleischetikettierungsüberwachungsaufgabe', article: 'die', meanings: ['sığır eti etiketleme denetimi görevi'] },
  ];
  const noOverflow = (page: Page) =>
    page.evaluate(() => {
      const main = document.querySelector('main')!;
      return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main.scrollWidth - main.clientWidth };
    });

  for (const [width, height, rootPx] of [[320, 568, 16], [390, 780, 16], [667, 375, 16], [320, 568, 24], [390, 780, 32]] as const) {
    test(`setup, session and summary hold at ${width}x${height} with ${rootPx}px text`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'Sizes are set by hand here');
      await page.setViewportSize({ width, height });
      await setTextSize(page, rootPx);
      await seed(page, LONG, {
        collections: [{ id: 'g1', kind: 'pdf', name: 'Achtung Deutsch Bölüm 1 konu sonu kelime listesi ve alıştırmalar.pdf', position: 0, sourceId: null, createdAt: 1 }],
        collectionMembers: [{ collectionId: 'g1', wordId: 'long', addedAt: 1 }],
      });
      expect(await noOverflow(page)).toEqual({ page: 0, main: 0 });
      await expect(startButton(page)).toBeInViewport();
      await pick(page, t.lang.de.directions.to_word);
      await start(page);
      expect(await noOverflow(page)).toEqual({ page: 0, main: 0 });
      await expect(action(page)).toBeInViewport();
      await field(page).fill('yanlış');
      await page.keyboard.press('Enter');
      await expect(feedback(page)).toBeVisible();
      expect(await noOverflow(page)).toEqual({ page: 0, main: 0 });
      await expect(action(page)).toBeInViewport();
    });
  }

  test('with the visible height cut to what a phone keyboard leaves, the next step stays on screen', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Sizes are set by hand here');
    await page.setViewportSize({ width: 390, height: 780 });
    await seed(page, WORDS.slice(0, 2));
    await start(page, t.lang.de.directions.to_word);
    // The app sets its own height just after the question appears. Replace that value instead of racing it.
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--session-height'))).not.toBe('');
    await page.evaluate(() => document.documentElement.style.setProperty('--session-height', '380px'));
    const box = await page.locator('main').boundingBox();
    expect(box!.height).toBeLessThanOrEqual(380);
    const [fieldBox, actionBox] = [await field(page).boundingBox(), await action(page).boundingBox()];
    expect(fieldBox!.y + fieldBox!.height).toBeLessThanOrEqual(380);
    expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(380);
  });

  test('the action keeps its distance from the answer card, on every kind of question', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await pick(page, t.practice.modes.article);
    await start(page);
    const gap = async () => {
      const [card, button] = [await page.locator('.practice-answer').boundingBox(), await action(page).boundingBox()];
      return button!.y - (card!.y + card!.height);
    };
    expect(await gap()).toBeGreaterThanOrEqual(12);
    await field(page).fill('x');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toBeVisible();
    expect(await gap()).toBeGreaterThanOrEqual(12);
  });

  test('the answer area does not move between question and feedback', async ({ page }) => {
    await seed(page, WORDS.slice(0, 2));
    await start(page, t.lang.de.directions.to_word);
    const before = await action(page).boundingBox();
    await field(page).fill('der Apfel');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toBeVisible();
    const after = await action(page).boundingBox();
    expect(Math.abs(after!.y - before!.y)).toBeLessThan(1);
  });
});

test.describe('a collection deleted around a round', () => {
  const TWO = WORDS.slice(0, 2);
  const COLLECTIONS = {
    collections: [{ id: 'g1', kind: 'pdf', name: 'Silinecek', position: 0, sourceId: null, createdAt: 1 }],
    collectionMembers: TWO.map((word) => ({ collectionId: 'g1', wordId: word.id, addedAt: 1 })),
  };

  const begin = async (page: Page, problems: string[]) => {
    pageErrors(page, problems);
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    await seed(page, WORDS, COLLECTIONS);
    await page.evaluate(() => localStorage.setItem('vosli.practice-settings.de', JSON.stringify({ mode: 'to_word', count: 10, scope: { all: false, favorites: false, difficult: false, collectionIds: ['g1'] }, includeFlagged: true })));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.practice.title);
    await start(page);
  };

  const deleteIt = async (page: Page) => {
    await page.goto('./#/collections/g1');
    await page.getByRole('button', { name: t.collections.deleteCollection }).click();
    await page.getByRole('dialog').getByRole('button', { name: t.common.delete }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.collections.title);
    await page.goto('./#/practice');
  };

  const allWordsChosen = async (page: Page) => {
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) })).toBeChecked();
    await expect(startButton(page)).toBeEnabled();
    // Still so after a reload, when the choice comes from what was saved.
    await page.reload();
    await expect(page.getByRole('checkbox', { name: new RegExp(t.practice.allWords) })).toBeChecked();
    await expect(startButton(page)).toBeEnabled();
  };

  test('during a round: the round goes on, then the choice returns to the learner', async ({ page }) => {
    const problems: string[] = [];
    await begin(page, problems);
    await answerRight(page, TWO);
    await deleteIt(page);
    await expect(feedback(page)).toBeVisible();
    await nextByButton(page);
    await answerRight(page, TWO);
    await action(page).click();
    await page.getByRole('button', { name: t.practice.anotherRound }).click();
    await allWordsChosen(page);
    await startButton(page).click();
    await expect(page.getByTestId('practice-question')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('deleting the words too: the round drops them and the app carries on', async ({ page }) => {
    const problems: string[] = [];
    await begin(page, problems);
    await answerRight(page, TWO);
    await page.goto('./#/collections/g1');
    await page.getByRole('button', { name: t.collections.deleteCollection }).click();
    await page.getByRole('dialog').getByRole('radio', { name: new RegExp(t.collections.deleteWithWords(1)) }).check();
    await page.getByRole('dialog').getByRole('button', { name: t.collections.deleteForeverConfirm }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.collections.title);
    await page.goto('./#/practice');
    await allWordsChosen(page);
    expect((await readTable(page, 'words')).map((word) => word.id)).not.toContain(TWO[0]!.id);
    expect(problems).toEqual([]);
  });

  test('after a round: changing the settings is not stuck on the deleted collection', async ({ page }) => {
    const problems: string[] = [];
    await begin(page, problems);
    await answerRight(page, TWO);
    await nextByButton(page);
    await answerRight(page, TWO);
    await action(page).click();
    await expect(page.getByRole('button', { name: t.practice.changeSettings })).toBeVisible();
    await deleteIt(page);
    await page.getByRole('button', { name: t.practice.changeSettings }).click();
    await allWordsChosen(page);
    expect(problems).toEqual([]);
  });
});

test('words deleted from the dictionary leave the open round, and the rest goes on', async ({ page }) => {
  const problems = pageErrors(page);
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await seed(page);
  await start(page, undefined, undefined);
  await page.goto('./#/dictionary');
  await page.getByRole('main').getByRole('button', { name: t.common.select, exact: true }).click();
  await page.getByRole('button', { name: t.common.selectAll }).click();
  await page.getByRole('checkbox', { name: /danke/ }).uncheck();
  await page.getByRole('main').getByRole('button', { name: t.common.delete, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: t.collections.deleteForeverConfirm }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.goto('./#/practice');
  const only = WORDS.filter((word) => word.id === 'danke');
  // Only the kept word is left to ask, and the round ends after it.
  await expect(page.getByTestId('practice-question')).toHaveText(/teşekkürler|danke/);
  await answerRight(page, only);
  await action(page).click();
  await expect(page.getByRole('button', { name: t.practice.anotherRound })).toBeVisible();
  expect(problems).toEqual([]);
  expect((await readTable(page, 'words')).map((word) => word.id)).toEqual(['danke']);
});
