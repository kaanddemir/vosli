import { studyDayOf } from '../src/core/studyDay';
import { type Page } from '@playwright/test';
import { DICTIONARY_LOAD, expect, meetNewWords, pageErrors, test } from './fixtures';
import { cardRecord, deleteRows, readTable, withIds, wordRecord, writeTables } from './library';
import { accessibilityProblems, atEachSize, setTextSize, settled, sidewaysScroll } from './layout';
import { formatCount } from '../src/i18n/format';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { t } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';

interface Seed {
  id: string;
  term: string;
  article: 'der' | 'die' | 'das' | null;
  meanings: string[];
}

const APFEL: Seed = { id: 'apfel', term: 'Apfel', article: 'der', meanings: ['elma'] };
const TUER: Seed = { id: 'tuer', term: 'Tür', article: 'die', meanings: ['kapı'] };
const DANKE: Seed = { id: 'danke', term: 'danke', article: null, meanings: ['teşekkürler'] };
const FLAGGED: Seed = { id: 'automat', term: 'Geldautomat', article: 'das', meanings: ['bankamatik'] };

const toRecord = (word: Seed) => wordRecord(word.id, word.term, word.article, word.meanings);

const DAY = 86_400_000;
const reviewCard = (wordId: string, track: string, due: number) => cardRecord(wordId, track, due);
const OVERDUE = () => Date.now() - DAY;
const LATER = () => Date.now() + 30 * DAY;

async function seed(page: Page, words: readonly Seed[], cards: unknown[] = [], hash = '#/review', meet = true) {
  await page.goto('./#/');
  await expect(page.locator('h1')).toBeVisible();
  await writeTables(page, { words: words.map(toRecord), cards });
  await page.goto(`./${hash}`);
  await page.reload();
  // Most of these are about answering: words nobody has met are shown first, which has its own tests.
  if (hash === '#/review' && meet) await meetNewWords(page);
}

interface LogRow { mode: string; grade?: string; hinted?: boolean; wordId: string; track: string; retry?: boolean }
interface CardRow { wordId: string; track: string; fsrs: { state: number; dueAt: number } }
const logs = (page: Page) => readTable<LogRow>(page, 'reviewLogs');
const cards = (page: Page) => readTable<CardRow>(page, 'cards');

const field = (page: Page) => page.getByLabel(t.practice.answerLabel);
const action = (page: Page) => page.getByTestId('practice-action');
const feedback = (page: Page) => page.getByTestId('practice-feedback');
const prompt = (page: Page) => page.getByTestId('practice-question');
const cue = (page: Page) => page.getByTestId('practice-cue');
const waiting = (page: Page) => page.getByRole('heading', { level: 1, name: t.review.summaryWaitingTitle });
const planButton = (page: Page) => page.locator('.today-status').getByRole('button', { name: t.reviewPlan.title });
const planDialog = (page: Page) => page.getByRole('dialog', { name: t.reviewPlan.title });
/** What the plan's lead says: the session's size and what it is, or why there is no session. */
const sessionLead = (n: number) => `${formatCount(n)}${t.reviewPlan.session(n)}`;
/** Home shows no numbers: they are read in the review plan, which is then closed again. */
async function expectPlan(page: Page, lead: string) {
  await planButton(page).click();
  await expect(planDialog(page).getByTestId('plan-hero')).toHaveText(lead);
  await page.keyboard.press('Escape');
  await expect(planDialog(page)).toHaveCount(0);
}
/** One of the plan's totals, by its label. Leaves the plan open. */
async function planCount(page: Page, label: string) {
  await planButton(page).click();
  return planDialog(page).locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
}
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const score = (page: Page) => page.getByTestId('practice-score');

/** A moment as the page's own clock and time zone show it. */
const timeOf = (page: Page, ms: number) => page.evaluate((at) => new Intl.DateTimeFormat('en-US', { timeStyle: 'short' }).format(at), ms);

const type = async (page: Page, text: string) => {
  await field(page).fill(text);
  await page.keyboard.press('Enter');
  await expect(feedback(page)).toBeVisible();
};
const next = async (page: Page) => {
  await action(page).click();
  await expect(feedback(page)).toHaveCount(0);
};

test.describe('home', () => {
  test('no vocabulary: nothing to review, and the review page leads to adding words', async ({ page }) => {
    await page.goto('./#/review');
    await page.reload();
    await expect(page.getByText(t.practice.emptyTitle)).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: t.nav.import })).toBeVisible();
  });

  test('words never studied are ready to study, not due, and nothing is scheduled by being imported', async ({ page }) => {
    await seed(page, [APFEL, TUER], [], '#/');
    await expectPlan(page, sessionLead(2));
    await expect(page.getByRole('main').locator('.btn-primary')).toHaveText(t.home.smartReview);
    expect(await cards(page)).toEqual([]);
  });

  test('due reviews are counted and open real Smart Review, with Free Practice still beside it', { tag: '@smoke' }, async ({ page }) => {
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('apfel', 'to_word', OVERDUE())], '#/');
    // Two cards are due, but a word is asked once a day: Home says what the session will ask.
    await expectPlan(page, sessionLead(1));
    await expect(page.getByRole('main').getByRole('link', { name: t.home.freePractice })).toBeVisible();
    await page.getByRole('main').locator('.btn-primary').click();
    await expect(prompt(page)).toBeVisible();
    await expect(page).toHaveURL(/#\/review$/);
    await expect(cue(page)).not.toContainText(t.review.newTag);
  });

  test('new questions and due reviews are told apart', async ({ page }) => {
    await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_meaning', OVERDUE())], '#/');
    await expectPlan(page, sessionLead(2));
  });

  test('the status opens the review plan: the session first, totals beside it, and focus comes back', async ({ page }) => {
    await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('apfel', 'to_word', OVERDUE())], '#/');
    // Home names the plan but states no number.
    await expect(page.locator('.today-status')).toHaveText(t.reviewPlan.title, DICTIONARY_LOAD);
    const opener = planButton(page);
    await opener.click();
    const dialog = planDialog(page);
    const close = dialog.getByRole('button', { name: t.common.close });
    await expect(close).toBeFocused();
    await expect(dialog.getByTestId('plan-hero')).toHaveText(sessionLead(2));
    await expect(dialog.getByTestId('plan-session')).toHaveText([t.reviewPlan.newWords(1), '1', t.reviewPlan.reviews(1), '1'].join(''));
    await expect(dialog.getByTestId('plan-beyond')).toHaveText([t.reviewPlan.today, '0 / 5', t.reviewPlan.dueNow, '1', t.reviewPlan.tomorrow, '1', t.reviewPlan.notStarted, '1'].join(''));
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    // The close icon does the same.
    await opener.click();
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await cards(page)).toHaveLength(2);
  });

  test.describe('the learning calendar', () => {
    /** Midday on Friday, December 25, wherever this runs. */
    const NOW = new Date(2026, 11, 25, 12).getTime();
    const daysAgo = (days: number) => new Date(2026, 11, 25 - days, 12).getTime();
    const firstAnswer = (wordId: string, at: number, extra: object = {}) => ({ mode: 'scheduled', wordId, track: 'to_meaning', at, result: 'correct', grade: 'good', day: studyDayOf(at), wasNew: true, schedulerVersion: 'vosli-v1/FSRS-6/ts-fsrs@6.0.0', ...extra });
    const calendar = (page: Page) => planDialog(page).getByTestId('plan-calendar');
    const day = (page: Page, label: string) => calendar(page).getByRole('cell', { name: label, exact: true });
    /** How much of a day's ring is drawn, in percent, or null where there is no ring. */
    const ring = async (page: Page, label: string) => {
      const cell = day(page, label);
      await expect(cell).toHaveCount(1);
      if ((await cell.locator('.calendar-ring').count()) === 0) return null;
      const fill = cell.locator('.calendar-fill');
      return (await fill.count()) === 0 ? 0 : parseFloat((await fill.getAttribute('stroke-dasharray'))!);
    };

    /** Yesterday 5 of 5, two days ago 7 of 5, three days ago 5 of 10, four days ago 2 with no goal known, in November 1. */
    async function openCalendar(page: Page) {
      await page.clock.setFixedTime(NOW);
      await page.goto('./#/');
      await expect(page.locator('h1')).toBeVisible();
      const met = [[0, 2], [1, 5], [2, 7], [3, 5], [4, 2], [30, 1]].flatMap(([ago, count]) => Array.from({ length: count! }, (_, i) => ({ id: `d${ago}-${i}`, at: daysAgo(ago!) })));
      const english = { id: 'en-1', at: daysAgo(6) };
      await writeTables(page, {
        words: [...met.map(({ id }) => toRecord({ id, term: id, article: null, meanings: ['x'] })), { ...toRecord({ id: 'en-1', term: 'word', article: null, meanings: ['x'] }), language: 'en' }],
        cards: [],
        reviewLogs: [...[...met, english].map(({ id, at }) => firstAnswer(id, at)), { id: 'practiced', mode: 'practice', wordId: 'd1-0', track: 'to_meaning', at: daysAgo(5), result: 'correct' }],
        meta: [{ key: 'dailyGoal', value: 'light' }, { key: 'goalHistory', value: [{ at: daysAgo(3), day: studyDayOf(daysAgo(3)), target: 10 }, { at: daysAgo(2), day: studyDayOf(daysAgo(2)), target: 5 }] }],
      });
      await page.reload();
      await planButton(page).click();
      await expect(calendar(page).locator('.calendar-fill').first()).toBeVisible();      await settled(page);
    }

    test('fills each day by the goal of that day, and only with new words of this language', async ({ page }) => {
      await openCalendar(page);
      await expect(calendar(page).getByRole('heading')).toHaveText('December 2026');
      expect(await ring(page, 'December 25: 2 / 5 new words')).toBe(40);
      expect(await ring(page, 'December 24: 5 / 5 new words')).toBe(100);
      // Beyond the goal the ring stays full, and the words are still said.
      expect(await ring(page, 'December 23: 7 / 5 new words')).toBe(100);
      expect(await ring(page, 'December 22: 5 / 10 new words')).toBe(50);
      // No goal is known for this one, so none is made up.
      expect(await ring(page, 'December 21: 2 new words')).toBeNull();
      // Free Practice, another language, an empty day and a day to come.
      for (const plain of ['20', '19', '18', '26']) expect(await ring(page, plain)).toBeNull();
      await expect(calendar(page).locator('[aria-current=date]')).toHaveText(/^25/);
      await expect(planDialog(page).getByTestId('plan-beyond')).toContainText('2 / 5');
    });

    test('goes to earlier months and back, by keyboard too, and never past this one', async ({ page }) => {
      await openCalendar(page);
      const previous = calendar(page).getByRole('button', { name: t.reviewPlan.previousMonth });
      const following = calendar(page).getByRole('button', { name: t.reviewPlan.nextMonth });
      const title = calendar(page).getByRole('heading');
      await expect(following).toHaveAttribute('aria-disabled', 'true');
      const before = await previous.boundingBox();
      await previous.press('Enter');
      await expect(title).toHaveText('November 2026');
      await expect(day(page, 'November 25: 1 new word')).toHaveCount(1);
      await expect(calendar(page).locator('[aria-current=date], .calendar-ring')).toHaveCount(0);
      await previous.click();
      await expect(title).toHaveText('October 2026');
      // The arrow is back where it was once the press has eased out.
      await expect.poll(() => previous.boundingBox()).toEqual(before);
      await following.press('Enter');
      await following.press('Enter');
      await expect(title).toHaveText('December 2026');
      await following.press('Enter');
      await expect(title).toHaveText('December 2026');
      await expect(following).toBeFocused();
      expect(await ring(page, 'December 24: 5 / 5 new words')).toBe(100);
    });

    for (const theme of ['light', 'dark'] as const) {
      test(`stands beside the numbers on a wide screen and under them on a narrow one, ${theme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        await openCalendar(page);
        const stats = planDialog(page).locator('.plan-stats');
        const boxes = async () => [(await stats.boundingBox())!, (await calendar(page).boundingBox())!] as const;
        await atEachSize(page, [[1280, 800], [768, 1024], [430, 932], [375, 667], [320, 568], [320, 568, 32]], async (_, { width }) => {
          const [left, right] = await boxes();
          if (width >= 768) expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
          else expect(right.y).toBeGreaterThanOrEqual(left.y + left.height);
          expect(await planDialog(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
          // No number is wider than its own circle, and none reaches into the next.
          expect(await calendar(page).locator('.calendar-day').evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().width <= node.parentElement!.getBoundingClientRect().width + 0.5))).toBe(true);
          // The month is never broken inside a word: at most its name and its year on two lines.
          expect(await calendar(page).getByRole('heading').evaluate((node) => node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight))).toBeLessThan(2.1);
          for (const button of await calendar(page).getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          expect(await accessibilityProblems(page, { within: 'dialog' })).toEqual([]);
        });
      });
    }
  });

  test('a studied library with only new skills left says so', async ({ page }) => {
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', LATER())], '#/');
    await expectPlan(page, sessionLead(1));
  });

  test('all reviews done: Smart Review still opens, and honestly has nothing to ask', async ({ page }) => {
    const later = LATER();
    await seed(page, [APFEL], ['to_meaning', 'to_word', 'article'].map((track) => reviewCard('apfel', track, later)), '#/');
    await expectPlan(page, t.home.doneStatus);
    await page.getByRole('main').getByRole('link', { name: t.home.smartReview }).click();
    await expect(page.getByText(t.review.emptyTitle)).toBeVisible();
    await expect(page.locator('.empty-fox')).toHaveAttribute('data-scene', 'rested');
  });

  test('deleted words and invalid cards are not counted', async ({ page }) => {
    await seed(page, [DANKE, APFEL], [reviewCard('danke', 'article', OVERDUE()), reviewCard('gone', 'to_meaning', OVERDUE()), reviewCard('danke', 'to_meaning', LATER()), reviewCard('danke', 'to_word', LATER()), ...['to_meaning', 'to_word', 'article'].map((track) => reviewCard('apfel', track, OVERDUE()))], '#/');
    await expectPlan(page, sessionLead(1));
    await expect(await planCount(page, t.reviewPlan.dueNow)).toHaveText('1');
    await page.keyboard.press('Escape');
    await expect(planDialog(page)).toHaveCount(0);
    await deleteRows(page, 'words', ['apfel']);
    await page.reload();
    await expectPlan(page, t.home.doneStatus);
  });
});

test.describe('a session', () => {
  test('a new word: asked, saved with its log, back after the scheduler\'s step, then done', { tag: '@smoke' }, async ({ page }) => {
    await page.clock.install();
    await seed(page, [APFEL]);
    await expect(prompt(page)).toHaveText('der Apfel');
    await expect(cue(page)).toContainText(t.review.newTag);
    await expect(field(page)).toBeFocused();

    await type(page, 'elma');
    await expect(feedback(page)).toContainText(t.practice.correct);
    expect(await logs(page)).toMatchObject([{ mode: 'scheduled', grade: 'good', wordId: 'apfel', track: 'to_meaning', wasNew: true }]);
    const [first] = await cards(page);
    expect(first).toMatchObject({ wordId: 'apfel', track: 'to_meaning', fsrs: { state: 1 } });

    await next(page);
    await expect(heading(page)).toHaveText(t.review.summaryWaitingTitle);
    await expect(page.getByTestId('review-continue')).toHaveCount(0);
    await expect(page.getByTestId('review-returning')).toHaveText(t.review.returning(1, await timeOf(page, first!.fsrs.dueAt)));
    await expect(prompt(page)).toHaveCount(0);
    expect(await logs(page)).toHaveLength(1);

    // Time alone brings no question: the way on appears, and the learner takes it.
    await page.clock.fastForward('10:01');
    await expect(page.getByTestId('review-continue')).toHaveText(t.review.continueWith(1));
    await expect(prompt(page)).toHaveCount(0);
    await page.reload();
    await page.getByTestId('review-continue').or(prompt(page)).first().waitFor();
    if (await page.getByTestId('review-continue').count()) await page.getByTestId('review-continue').click();
    await expect(prompt(page)).toHaveText('der Apfel');
    await expect(cue(page)).toContainText(t.practice.retry);
    await type(page, 'elma');
    await expect((await cards(page))[0]).toMatchObject({ fsrs: { state: 2 } });
    expect((await logs(page))[1]).toMatchObject({ retry: true, grade: 'good' });

    await expect(action(page)).toHaveText(t.practice.seeSummary);
    await action(page).click();
    await expect(score(page)).toHaveText('1');
    // The answers just seen would give the word's next skill away, so it waits for tomorrow and today is done.
    await expect(heading(page)).toHaveText(t.review.summaryTitle);
    await expect(page.getByTestId('review-continue')).toHaveCount(0);
    await page.clock.fastForward('24:00:00');
    await expect(page.getByTestId('review-continue')).toHaveText(t.review.continueWith(1));
  });

  test('with nothing due, new or waiting, it says it is complete, and practice and leaving remain', async ({ page }) => {
    const later = LATER();
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('apfel', 'to_word', later), reviewCard('apfel', 'article', later)]);
    await type(page, 'elma');
    await action(page).click();
    await expect(heading(page)).toHaveText(t.review.summaryTitle);
    await expect(page.getByTestId('review-continue')).toHaveCount(0);
    await expect(waiting(page)).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('link', { name: t.home.freePractice })).toHaveClass(/btn-primary/);
    await page.getByRole('button', { name: t.common.close }).click();
    await expect(page).toHaveURL(/#\/$/);
  });

  test('a waiting session resumes: leaving and coming back keeps it, and the question is asked once it is due', async ({ page }) => {
    await page.clock.install();
    await seed(page, [APFEL]);
    await type(page, 'elma');
    await next(page);
    await expect(waiting(page)).toBeVisible();
    await page.goto('./#/');
    await expect(heading(page)).toBeVisible();
    await page.goto('./#/review');
    await expect(waiting(page)).toBeVisible();
    await expect(prompt(page)).toHaveCount(0);
    await page.clock.fastForward('10:01');
    await page.goto('./#/');
    await expect(heading(page)).toBeVisible();
    await page.goto('./#/review');
    await expect(prompt(page)).toHaveText('der Apfel');
    await expect(cue(page)).toContainText(t.practice.retry);
  });

  test('wrong is Again and comes back in about a minute, never straight away', async ({ page }) => {
    await page.clock.install();
    await seed(page, [APFEL, TUER]);
    const wrongWord = await prompt(page).innerText();
    await type(page, 'bilmem');
    expect((await logs(page))[0]).toMatchObject({ grade: 'again' });
    await next(page);
    expect(await prompt(page).innerText()).not.toBe(wrongWord);
    await field(page).fill(wrongWord.includes('Apfel') ? 'kapı' : 'elma');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toBeVisible();
    await next(page);
    await expect(waiting(page)).toBeVisible();
    await page.clock.fastForward('01:01');
    await page.getByTestId('review-continue').click();
    await expect(prompt(page)).toHaveText(wrongWord);
  });

  test('showing the answer is Again, once, even when pressed twice, and whatever was typed is ignored', async ({ page }) => {
    await seed(page, [APFEL]);
    await field(page).fill('yarım');
    await page.getByTestId('practice-reveal').dblclick();
    await expect(feedback(page)).toContainText(t.practice.revealed);
    await expect(page.getByTestId('practice-answer-shown')).toContainText('elma');
    await expect(field(page)).toHaveValue('');
    await expect(field(page)).toBeFocused();
    expect(await logs(page)).toHaveLength(1);
    expect((await logs(page))[0]).toMatchObject({ grade: 'again', result: 'wrong' });
    await expect((await cards(page))[0]).toMatchObject({ fsrs: { state: 1 } });
  });

  test('a hint makes a right answer Hard, and a reload cannot wipe the hint', async ({ page }) => {
    await seed(page, [APFEL]);
    await page.getByRole('button', { name: t.practice.hint }).click();
    await expect(page.getByTestId('practice-hint')).toHaveText(t.practice.hintShown('e•••'));
    await page.reload();
    await expect(page.getByTestId('practice-hint')).toBeVisible();
    await type(page, 'elma');
    await expect(feedback(page)).toContainText(t.practice.correctHinted);
    expect((await logs(page))[0]).toMatchObject({ grade: 'hard', hinted: true });
  });

  test('a missing umlaut that is not put right is Again', async ({ page }) => {
    const later = LATER();
    await seed(page, [TUER], [reviewCard('tuer', 'to_meaning', later), reviewCard('tuer', 'article', later), { ...reviewCard('tuer', 'to_word', OVERDUE()) }]);
    await expect(prompt(page)).toHaveText('kapı');
    await field(page).fill('die Tur');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('practice-nudge')).toHaveText(t.review.fixIt(t.practice.reasons.transliteration));
    expect(await logs(page)).toEqual([]);
    await type(page, 'die Tuer');
    await expect(feedback(page)).toContainText(t.practice.reasons.transliteration);
    expect((await logs(page))[0]).toMatchObject({ grade: 'again' });
    expect((await cards(page)).find((card) => card.track === 'to_word')).toMatchObject({ fsrs: { state: 3 } });
  });

  test('each skill is its own card: article questions use the article buttons', async ({ page }) => {
    const later = LATER();
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', later), reviewCard('apfel', 'to_word', later), reviewCard('apfel', 'article', OVERDUE())]);
    await expect(cue(page)).toContainText(t.practice.articleCue);
    await page.getByRole('button', { name: 'der', exact: true }).click();
    await expect(feedback(page)).toContainText(t.practice.correct);
    const rows = await cards(page);
    expect(rows.find((card) => card.track === 'article')!.fsrs.dueAt).toBeGreaterThan(Date.now());
    expect(rows.find((card) => card.track === 'to_meaning')!.fsrs.dueAt).toBe(later);
    expect(rows.find((card) => card.track === 'to_word')!.fsrs.dueAt).toBe(later);
  });

  test('German letters go into the answer with no focus lost', async ({ page }) => {
    const later = LATER();
    await seed(page, [TUER], [reviewCard('tuer', 'to_meaning', later), reviewCard('tuer', 'article', later), reviewCard('tuer', 'to_word', OVERDUE())]);
    await field(page).fill('die T');
    await page.getByRole('button', { name: t.practice.insert('ü') }).click();
    await expect(field(page)).toHaveValue('die Tü');
    await expect(field(page)).toBeFocused();
  });

  test('a word asked today keeps its other skill for tomorrow, when it is asked', async ({ page }) => {
    await page.clock.install();
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('apfel', 'to_word', OVERDUE())]);
    await expect(page.getByTestId('practice-count')).toContainText('0 / 1');
    await type(page, (await cue(page).innerText()).includes(t.lang.de.cue.to_meaning) ? 'elma' : 'der Apfel');
    await action(page).click();
    await expect(heading(page)).toHaveText(t.review.summaryTitle);
    await expect(page.getByTestId('review-continue')).toHaveCount(0);
    await page.clock.fastForward('24:00:00');
    await page.getByTestId('review-continue').click();
    await expect(prompt(page)).toBeVisible();
    await type(page, (await cue(page).innerText()).includes(t.lang.de.cue.to_meaning) ? 'elma' : 'der Apfel');
    expect(await logs(page)).toHaveLength(2);
  });

  test('closing early still offers the new words left, and it disappears once none can be asked', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    const answerShown = async () => type(page, (await prompt(page).innerText()).includes('Apfel') ? 'elma' : 'kapı');
    await answerShown();
    await next(page).catch(() => undefined);
    await page.getByRole('button', { name: t.common.close }).click();
    await expect(page.getByTestId('review-continue')).toHaveText(t.review.continueWith(1));
    await page.getByTestId('review-continue').click();
    await expect(prompt(page)).toBeVisible();
    await meetNewWords(page);
    await answerShown();
    await next(page);
    await expect(heading(page)).toHaveText(t.review.summaryWaitingTitle);
    await expect(page.getByTestId('review-continue')).toHaveCount(0);
    expect(await logs(page)).toHaveLength(2);
  });

  test('a large library gets a finite session with a way to continue', async ({ page }) => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `w${i}`, term: `Xqzw${i}`, article: null, meanings: [`anlam${i}`] }));
    await seed(page, many);
    await expect(page.getByTestId('practice-count')).toContainText('0 / 5');
    await page.getByRole('button', { name: t.common.close }).click();
    await expect(page).toHaveURL(/#\/$/);
    expect(await cards(page)).toEqual([]);
  });
});

test.describe('the daily goal', () => {
  const words = (count: number): Seed[] => Array.from({ length: count }, (_, i) => ({ id: `w${i}`, term: `Xqzw${i}`, article: null, meanings: ['anlam'] }));
  /** Answers every question of the session on screen. */
  async function answerAll(page: Page, count: number) {
    for (let i = 0; i < count; i++) {
      await meetNewWords(page);
      await type(page, 'anlam');
      await action(page).click();
      await expect(feedback(page)).toHaveCount(0);
    }
  }

  test('shapes the session, says when it is reached, and more is one press away', { tag: '@smoke' }, async ({ page }) => {
    await page.clock.install();
    await page.goto('./#/');
    await expect(heading(page)).toBeVisible();
    await writeTables(page, { meta: [{ key: 'dailyGoal', value: 'light' }] });
    await seed(page, words(8), [], '#/');
    await expectPlan(page, sessionLead(5));
    await page.goto('./#/review');
    await expect(page.getByTestId('practice-count')).toContainText('0 / 5');
    await answerAll(page, 5);
    // Steps still run, so nothing claims the day is over; going on is offered beside them.
    await expect(heading(page)).toHaveText(t.review.summaryWaitingTitle);
    await expect(page.getByTestId('review-continue')).toHaveCount(0);
    await expect(page.getByTestId('review-returning')).toBeVisible();
    await expect(page.getByTestId('review-more')).toHaveText(t.goal.more);

    await page.getByRole('button', { name: t.common.close }).click();
    await expect(await planCount(page, t.reviewPlan.today)).toHaveText('5 / 5');
    await expect(planDialog(page).getByTestId('plan-hero')).toContainText(':');
    await expect(planDialog(page).getByTestId('plan-beyond')).toContainText(t.reviewPlan.later);
    await page.keyboard.press('Escape');

    await page.goto('./#/review');
    await page.getByTestId('review-more').click();
    await expect(page.getByTestId('practice-count')).toContainText('0 / 3');
  });

  test('is changed in Settings, by name, and kept', async ({ page }) => {
    await seed(page, words(40), [], '#/settings');
    const goal = page.getByRole('group', { name: t.goal.label });
    await expect(goal.getByRole('radio')).toHaveCount(3);
    await expect(goal.getByRole('radio', { name: t.goal.perDay(5) })).toBeChecked();
    await goal.getByRole('radio', { name: t.goal.perDay(20) }).check();
    await expect.poll(async () => (await readTable<{ key: string; value: unknown }>(page, 'meta')).find((row) => row.key === 'dailyGoal')?.value).toBe('strong');
    await page.reload();
    await expect(goal.getByRole('radio', { name: t.goal.perDay(20) })).toBeChecked();
    await page.goto('./#/');
    await expectPlan(page, sessionLead(20));
    await expect(await planCount(page, t.reviewPlan.today)).toHaveText('0 / 20');
  });

  test('is one row with the chosen surface behind the choice, by pointer and arrow keys, at every width', async ({ page }) => {
    await seed(page, [APFEL], [], '#/settings');
    const goal = page.getByRole('group', { name: t.goal.label });
    /** How many whole pixels the surface is from the chosen label, and how many rows the four choices take. */
    const layout = () => goal.evaluate((group) => {
      const thumb = group.querySelector('.goal-thumb')!.getBoundingClientRect();
      const chosen = group.querySelector('label:has(input:checked)')!.getBoundingClientRect();
      const labels = [...group.querySelectorAll('label')].map((label) => label.getBoundingClientRect());
      return {
        off: Math.floor(Math.max(Math.abs(thumb.x - chosen.x), Math.abs(thumb.y - chosen.y), Math.abs(thumb.width - chosen.width), Math.abs(thumb.height - chosen.height))),
        rows: new Set(labels.map((box) => Math.round(box.y))).size,
        clipped: [...group.querySelectorAll('label > span')].some((name) => name.scrollWidth > name.clientWidth),
        small: labels.some((box) => box.height < 44),
        sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    const oneRow = { off: 0, rows: 1, clipped: false, small: false, sideways: false };
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(layout).toEqual(oneRow);
    }
    await goal.locator('label').filter({ hasText: /^5$/ }).click();
    await expect.poll(layout).toEqual(oneRow);
    // Safari does not focus a radio on click.
    await goal.getByRole('radio', { name: t.goal.perDay(5) }).focus();
    for (const name of [t.goal.perDay(10), t.goal.perDay(20)]) {
      await page.keyboard.press('ArrowRight');
      await expect(goal.getByRole('radio', { name })).toBeChecked();
      await expect.poll(layout).toEqual(oneRow);
    }
    // Text at 200% on the narrowest phone: numbers still fit in their row.
    await page.setViewportSize({ width: 320, height: 800 });
    await setTextSize(page, 32);
    await expect.poll(layout).toEqual(oneRow);
  });

  test('Home left open overnight shows the new day when it is looked at again', async ({ page }) => {
    await page.clock.install();
    const tomorrow = Date.now() + DAY;
    await seed(page, [APFEL], ['to_meaning', 'to_word', 'article'].map((track) => reviewCard('apfel', track, tomorrow)), '#/');
    await expectPlan(page, t.home.doneStatus);
    await page.clock.fastForward('24:00:00');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(planButton(page)).toBeVisible();
    await expectPlan(page, sessionLead(1));
  });
});

test.describe('meeting new words', () => {
  const intro = (page: Page) => page.getByTestId('intro-meaning');

  test('a new word is shown with its meaning first, ungraded, and asked after the others', { tag: '@smoke' }, async ({ page }) => {
    await seed(page, [APFEL, TUER], [], '#/review', false);
    await expect(cue(page)).toHaveText(t.review.introCue);
    const first = await prompt(page).innerText();
    await expect(intro(page)).toHaveText(first.includes('Apfel') ? 'elma' : 'kapı');
    await expect(field(page)).toHaveCount(0);
    await expect(action(page)).toBeFocused();
    expect(await accessibilityProblems(page)).toEqual([]);
    // Read by keyboard; a reload keeps the place.
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await expect(prompt(page)).not.toHaveText(first);
    await page.reload();
    await expect(intro(page)).toBeVisible();
    await expect(prompt(page)).not.toHaveText(first);
    await meetNewWords(page);
    // Now asked, the first one first, and only now does anything count.
    await expect(prompt(page)).toHaveText(first);
    await expect(field(page)).toBeFocused();
    await expect(page.getByTestId('practice-count')).toContainText('0 / 2');
    expect(await logs(page)).toEqual([]);
    expect(await cards(page)).toEqual([]);
  });

  test('a held Enter does not run through words unread', async ({ page }) => {
    await seed(page, [APFEL, TUER, DANKE], [], '#/review', false);
    const first = await prompt(page).innerText();
    await page.waitForTimeout(300);
    await page.keyboard.down('Enter');
    await expect(prompt(page)).not.toHaveText(first);
    const second = await prompt(page).innerText();
    await page.waitForTimeout(300);
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(prompt(page)).toHaveText(second);
  });

  test('a due word, its next skill and a word known from Free Practice are asked straight away', async ({ page }) => {
    await page.goto('./#/');
    await expect(heading(page)).toBeVisible();
    await writeTables(page, { reviewLogs: [{ mode: 'practice', wordId: 'danke', track: 'to_meaning', at: 2, result: 'correct' }] });
    await seed(page, [APFEL, DANKE], [reviewCard('apfel', 'to_meaning', OVERDUE())], '#/review', false);
    await expect(field(page)).toBeVisible();
    await expect(intro(page)).toHaveCount(0);
    await type(page, 'elma');
    await next(page);
    await expect(prompt(page)).toHaveText('danke');
    await expect(field(page)).toBeVisible();
  });

  test('the summary keeps new words apart from reviewed ones', async ({ page }) => {
    await seed(page, [APFEL, DANKE], [reviewCard('apfel', 'to_meaning', OVERDUE())]);
    await type(page, 'elma');
    await next(page);
    await meetNewWords(page);
    await type(page, 'teşekkürler');
    await action(page).click();
    await expect(score(page)).toHaveText(t.practice.firstTry(1, 1));
    const summary = page.getByTestId('practice-summary');
    await expect(summary).toContainText(t.review.remembered);
    await expect(summary.getByText(t.review.newWords)).toHaveCount(2);
    await expect(summary).toContainText('danke');
  });
});

test.describe('article questions', () => {
  const settled = () => [reviewCard('tuer', 'to_meaning', LATER()), reviewCard('tuer', 'to_word', OVERDUE())];

  test('a right article asks for no more, a wrong one makes a card for later', async ({ page }) => {
    await seed(page, [TUER, APFEL], [...settled(), reviewCard('apfel', 'to_meaning', LATER()), reviewCard('apfel', 'to_word', OVERDUE())]);
    for (let i = 0; i < 2; i++) {
      await type(page, (await prompt(page).innerText()) === 'elma' ? 'der Apfel' : 'der Tür');
      // Waits for the answered question to leave, so the next pass reads the new one.
      await next(page);
    }
    const articles = (await cards(page)).filter((card) => card.track === 'article');
    expect(articles).toMatchObject([{ wordId: 'tuer', fsrs: { state: 0 } }]);
  });

  test('the correction message is on screen at 320px with 200% text', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await setTextSize(page, 32);
    await seed(page, [TUER], settled());
    await field(page).fill('die Tur');
    await page.keyboard.press('Enter');
    const message = page.getByTestId('practice-nudge');
    await expect(message).toBeVisible();
    await expect.poll(async () => {
      const [text, button] = await Promise.all([message.boundingBox(), action(page).boundingBox()]);
      return text!.y >= 0 && text!.y + text!.height <= button!.y;
    }).toBe(true);
    await expect(field(page)).toBeFocused();
  });
});

test.describe('one more try', () => {
  const due = () => [reviewCard('tuer', 'to_meaning', LATER()), reviewCard('tuer', 'article', LATER()), reviewCard('tuer', 'to_word', OVERDUE())];
  const nudge = (page: Page) => page.getByTestId('practice-nudge');
  const attempt = async (page: Page, text: string) => {
    await field(page).fill(text);
    await page.keyboard.press('Enter');
    await expect(nudge(page)).toBeVisible();
  };

  test('a slip can be put right once, without the answer being shown, and counts as Hard', { tag: '@smoke' }, async ({ page }) => {
    await seed(page, [TUER], due());
    await attempt(page, 'die Tur');
    await expect(nudge(page)).toHaveText(t.review.fixIt(t.practice.reasons.transliteration));
    await expect(field(page)).toHaveValue('die Tur');
    await expect(field(page)).toBeFocused();
    // Nothing gives the answer away, and pressing Enter again changes nothing.
    await expect(page.getByRole('main')).not.toContainText('Tür');
    await expect(action(page)).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    expect(await logs(page)).toEqual([]);
    // A reload keeps the text and does not give a third try.
    await page.reload();
    await expect(field(page)).toHaveValue('die Tur');
    await type(page, 'die Tür');
    await expect(feedback(page)).toContainText(t.review.corrected);
    expect(await logs(page)).toMatchObject([{ grade: 'hard', result: 'correct' }]);
    await action(page).click();
    await expect(page.getByTestId('practice-summary')).toContainText(t.review.afterFix);
  });

  test('a real other word one letter away is a mix-up, marked at once', async ({ page }) => {
    const haus: Seed = { id: 'haus', term: 'Haus', article: 'das', meanings: ['ev'] };
    await seed(page, [haus], [reviewCard('haus', 'to_meaning', LATER()), reviewCard('haus', 'article', LATER()), reviewCard('haus', 'to_word', OVERDUE())]);
    await type(page, 'die Maus');
    expect(await logs(page)).toMatchObject([{ grade: 'again' }]);
  });

  test('a synonym is right but asks for the word meant, which then counts in full', async ({ page }) => {
    const pforte: Seed = { id: 'pforte', term: 'Pforte', article: 'die', meanings: ['kapı'] };
    const settled = ['to_meaning', 'to_word', 'article'].map((track) => reviewCard('pforte', track, LATER()));
    await seed(page, [TUER, pforte], [...due(), ...settled]);
    await attempt(page, 'die Pforte');
    await expect(nudge(page)).toContainText(t.review.synonym);
    await expect(field(page)).toHaveValue('');
    await type(page, 'die Tür');
    await expect(feedback(page)).toContainText(t.practice.correct);
    expect(await logs(page)).toMatchObject([{ grade: 'good', result: 'correct' }]);
  });

  test('Free Practice still marks a slip at once', async ({ page }) => {
    await seed(page, [TUER], [], '#/practice');
    await page.locator('.segmented label').filter({ hasText: new RegExp(`^${t.lang.de.directions.to_word}$`) }).click();
    await page.getByRole('button', { name: t.practice.start }).click();
    await type(page, 'die Tur');
    await expect(feedback(page)).toContainText(t.practice.reasons.transliteration);
    await expect(nudge(page)).toHaveCount(0);
  });
});

test.describe('safety', () => {
  test('double presses schedule one answer', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    await field(page).fill('elma');
    await page.getByTestId('practice-action').dblclick();
    await expect(feedback(page)).toBeVisible();
    await field(page).press('Enter');
    expect(await logs(page)).toHaveLength(1);
  });

  test('held Enter answers once and does not skip the feedback', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    await field(page).fill('x');
    // Further downs with no up are what a held key sends: they arrive with event.repeat set.
    await page.keyboard.down('Enter');
    await expect(feedback(page)).toBeVisible();
    // Past the pause after answering, so only the check for repeats is left to stop it.
    await page.waitForTimeout(450);
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(feedback(page)).toBeVisible();
    expect(await logs(page)).toHaveLength(1);
  });

  test('a reload on the feedback keeps it and adds nothing', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    const asked = await prompt(page).innerText();
    await type(page, 'bilmem');
    const before = await cards(page);
    await page.reload();
    await expect(feedback(page)).toBeVisible();
    await expect(prompt(page)).toHaveText(asked);
    await expect(field(page)).toHaveValue('bilmem');
    expect(await logs(page)).toHaveLength(1);
    expect(await cards(page)).toEqual(before);
  });

  test('coming back later resumes the session in its place, with earlier answers kept', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    await type(page, 'bilmem');
    await next(page);
    await page.goto('./#/');
    await expect(heading(page)).toBeVisible();
    await page.goto('./#/review');
    await expect(page.getByTestId('practice-count')).toContainText('1 / 2');
    expect(await logs(page)).toHaveLength(1);
  });

  test('closing shows what was done and saved, and the card keeps its schedule', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    await type(page, 'bilmem');
    await next(page);
    await page.getByRole('button', { name: t.common.close }).click();
    await expect(score(page)).toHaveText('1');
    await expect(page.getByTestId('practice-summary')).toContainText(t.review.newWordsMet(1));
    await expect(heading(page)).toHaveText(t.review.summaryWaitingTitle);
    await expect(waiting(page)).toBeVisible();
    expect(await cards(page)).toHaveLength(1);
    await page.getByRole('button', { name: t.common.close }).click();
    await expect(page).toHaveURL(/#\/$/);
  });

  test('leaving a finished summary means the next visit starts fresh, while a reload keeps it', async ({ page }) => {
    await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('tuer', 'to_meaning', LATER()), reviewCard('tuer', 'to_word', LATER()), reviewCard('tuer', 'article', LATER())]);
    await type(page, 'elma');
    await action(page).click();
    await expect(score(page)).toBeVisible();
    await page.reload();
    await expect(score(page)).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: t.home.freePractice }).click();
    await expect(heading(page)).toHaveText(t.practice.title);
    // Something to ask today: the words above are done until tomorrow.
    await writeTables(page, { words: [toRecord(DANKE)] });
    await page.goto('./#/review');
    await expect(prompt(page)).toHaveText('danke');
    await expect(score(page)).toHaveCount(0);
  });

  test('continuing keeps the new session through a reload', async ({ page }) => {
    await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('tuer', 'to_meaning', OVERDUE())]);
    await type(page, (await prompt(page).innerText()).includes('Apfel') ? 'elma' : 'kapı');
    await next(page);
    await page.getByRole('button', { name: t.common.close }).click();
    await page.getByTestId('review-continue').click();
    await expect(prompt(page)).toBeVisible();
    const asked = await prompt(page).innerText();
    await page.getByRole('button', { name: t.practice.hint }).click();
    await page.reload();
    await expect(prompt(page)).toHaveText(asked);
    await expect(page.getByTestId('practice-hint')).toBeVisible();
  });

  test('a question already answered in another tab is not asked again', async ({ page, context }) => {
    const due = OVERDUE();
    await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_meaning', due), reviewCard('tuer', 'to_meaning', due)]);
    const first = await prompt(page).innerText();
    const second = await context.newPage();
    await second.goto('./#/review');
    await expect(prompt(second)).toHaveText(first);
    const answerOf = (text: string) => (text.includes('Apfel') ? 'elma' : 'kapı');
    await type(second, answerOf(first));
    const otherWord = await (async () => {
      await next(second);
      return prompt(second).innerText();
    })();
    await type(second, answerOf(otherWord));
    expect(await logs(page)).toHaveLength(2);
    const before = await cards(page);

    // This tab still shows the first question from before those answers.
    await field(page).fill(answerOf(first));
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('practice-save-message')).toHaveText(t.review.conflict);
    expect(await logs(page)).toHaveLength(2);
    expect(await cards(page)).toEqual(before);

    // And the second card, answered there, is passed over here.
    await action(page).click();
    await expect(prompt(page)).toHaveCount(0);
    expect(await logs(page)).toHaveLength(2);
  });

  test('a word deleted during the session is passed over', async ({ page }) => {
    await seed(page, [APFEL, TUER]);
    const asked = await prompt(page).innerText();
    await type(page, 'bilmem');
    const other = asked.includes('Apfel') ? TUER : APFEL;
    await deleteRows(page, 'words', [other.id]);
    await next(page);
    await expect(waiting(page)).toBeVisible();
    expect(await logs(page)).toHaveLength(1);
  });

  test('an answer to a word edited in another tab does not count', async ({ page }) => {
    await seed(page, [APFEL]);
    await expect(prompt(page)).toBeVisible();
    await writeTables(page, { words: [{ ...toRecord(APFEL), meanings: ['alma'] }] });
    await type(page, 'elma');
    await expect(page.getByTestId('practice-save-message')).toHaveText(t.review.conflict);
    expect(await logs(page)).toEqual([]);
    expect(await cards(page)).toEqual([]);
  });

  test('editing an article through the app resets the skills it affects', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Same data path, covered at the database level as well');
    const later = LATER();
    await seed(page, [APFEL], ['to_meaning', 'to_word', 'article'].map((track) => reviewCard('apfel', track, later)), '#/dictionary/apfel/edit');
    await page.getByRole('radio', { name: 'die', exact: true }).check();
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(page).not.toHaveURL(/edit$/);
    await expect.poll(async () => (await cards(page)).map((card) => card.track).sort()).toEqual(['to_meaning']);
    expect((await cards(page)).every((card) => card.fsrs.dueAt === later)).toBe(true);
  });

  test('restoring a backup brings the schedule back and a due card is asked', { tag: '@smoke' }, async ({ page }) => {
    const due = OVERDUE();
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', due)], '#/');
    await expectPlan(page, sessionLead(1));
    const backup = { app: 'vosli', backupVersion: 1, schemaVersion: 1, exportedAt: 1 };
    const tables = { words: withIds([toRecord(APFEL)]), cards: withIds([reviewCard('apfel', 'to_meaning', due)]), reviewLogs: [], collections: [], collectionMembers: [], sources: [], importRows: [], meta: [{ key: 'learningLanguage', value: 'de' }] };
    await writeTables(page, { cards: [{ ...reviewCard('apfel', 'to_meaning', LATER()) }] });
    await page.goto('./#/settings');
    await page.locator('input[type="file"]').setInputFiles({ name: 'yedek.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...backup, tables })) });
    // The app reloads once the backup is in.
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: t.restore.confirm, exact: true }).click()]);
    await expect.poll(async () => (await cards(page))[0]?.fsrs.dueAt).toBe(due);
    await page.goto('./#/');
    await page.reload();
    await expectPlan(page, sessionLead(1));
  });
});

test('the answer can be shown by keyboard alone, and Enter then moves on', async ({ page, isMobile, browserName }) => {
  test.skip(isMobile || browserName === 'webkit', 'Tab order needs a keyboard, and Safari skips buttons by default');
  await seed(page, [APFEL, TUER]);
  await expect(field(page)).toBeFocused();
  const reveal = page.getByTestId('practice-reveal');
  for (let i = 0; i < 8 && !(await reveal.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(reveal).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(feedback(page)).toContainText(t.practice.revealed);
  expect(await logs(page)).toHaveLength(1);
});

test.describe('deleting a word', () => {
  test('from its page: the warning is exact, and every trace of it goes', async ({ page }) => {
    await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_meaning', OVERDUE()), reviewCard('tuer', 'to_meaning', OVERDUE())], '#/dictionary/apfel');
    await writeTables(page, { reviewLogs: [{ mode: 'practice', wordId: 'apfel', track: 'to_meaning', at: 1, result: 'correct' }, { mode: 'practice', wordId: 'tuer', track: 'to_meaning', at: 2, result: 'correct' }] });
    await page.getByRole('button', { name: t.dictionary.deleteWord }).click();
    await expect(page.getByRole('dialog')).toContainText(t.dictionary.deleteBody);
    await page.getByRole('dialog').getByRole('button', { name: t.common.delete }).click();
    await expect(heading(page)).toHaveText(t.dictionary.title);
    expect((await readTable<{ id: string }>(page, 'words')).map((word) => word.id)).toEqual(['tuer']);
    expect((await cards(page)).map((card) => card.wordId)).toEqual(['tuer']);
    expect((await logs(page)).map((log) => log.wordId)).toEqual(['tuer']);
  });

  test('while its question is on screen in Smart Review: the answer does not count and nothing comes back', async ({ page }) => {
    await seed(page, [APFEL]);
    await expect(prompt(page)).toBeVisible();
    await deleteRows(page, 'words', ['apfel']);
    await type(page, 'elma');
    await expect(page.getByTestId('practice-save-message')).toHaveText(t.review.conflict);
    expect(await cards(page)).toEqual([]);
    expect(await logs(page)).toEqual([]);
  });

  test('while its question is on screen in Free Practice: no history is left behind and a backup stays valid', async ({ page }) => {
    await seed(page, [APFEL, TUER], [], '#/practice');
    await page.locator('.segmented label').filter({ hasText: new RegExp(`^${t.lang.de.directions.to_meaning}$`) }).click();
    await page.getByRole('button', { name: t.practice.start }).click();
    const asked = await prompt(page).innerText();
    const id = asked.includes('Apfel') ? 'apfel' : 'tuer';
    await deleteRows(page, 'words', [id]);
    await type(page, 'x');
    await expect.poll(async () => (await logs(page)).filter((log) => log.wordId === id)).toEqual([]);
    await next(page);
    await expect(prompt(page)).not.toHaveText(asked);
  });
});

test.describe('editing a word', () => {
  const later = () => ['to_meaning', 'to_word', 'article'].map((track) => reviewCard('apfel', track, LATER()));

  test('says beforehand when progress would start over, and only then', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Same form');
    await seed(page, [APFEL], later(), '#/dictionary/apfel/edit');
    const note = page.getByTestId('word-reset-note');
    const turkish = page.locator('#word-meaning');
    await expect(turkish).toHaveValue('elma');
    await expect(note).toHaveCount(0);
    await turkish.fill('elma, alma');
    await expect(note).toHaveCount(0);
    await turkish.fill('armut');
    await expect(note).toHaveText(t.wordForm.resetNote(2));
    await turkish.fill('elma');
    await page.getByRole('radio', { name: 'die', exact: true }).check();
    await expect(note).toHaveText(t.wordForm.resetNote(2));
  });

  test('removing one of two meanings keeps every card; removing all resets only the language skills', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Same form');
    const two: Seed = { ...APFEL, meanings: ['elma', 'alma'] };
    await seed(page, [two], later(), '#/dictionary/apfel/edit');
    const before = await cards(page);
    const note = page.getByTestId('word-reset-note');
    const turkish = page.locator('#word-meaning');
    await turkish.fill('alma');
    await expect(note).toHaveCount(0);
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(page).not.toHaveURL(/edit/);
    await expect.poll(() => readTable<{ id: string; meanings: string[] }>(page, 'words').then((rows) => rows[0]!.meanings)).toEqual(['alma']);
    expect(await cards(page)).toEqual(before);

    await page.goto('./#/dictionary/apfel/edit');
    await turkish.fill('armut');
    await expect(note).toHaveText(t.wordForm.resetNote(2));
    await page.getByRole('button', { name: t.common.save }).click();
    await expect.poll(async () => (await cards(page)).map((card) => card.track)).toEqual(['article']);
    expect((await cards(page))[0]).toEqual(before.find((card) => card.track === 'article'));
  });

  test('during a session: a card whose answer changed does not come back with its old schedule', async ({ page }) => {
    await page.clock.install();
    await seed(page, [APFEL]);
    await type(page, 'elma');
    await next(page);
    await expect(waiting(page)).toBeVisible();
    await writeTables(page, { words: [{ ...toRecord(APFEL), meanings: ['armut'] }] });
    await deleteRows(page, 'cards');
    await page.clock.fastForward('10:01');
    await page.reload();
    await expect(prompt(page)).toHaveCount(0);
    await expect(score(page)).toHaveText('1');
  });
});

test.describe('home without waiting', () => {
  test('a stored result for the same words shows the number with no dictionary at all', async ({ page }) => {
    await seed(page, [FLAGGED, APFEL], [reviewCard('apfel', 'to_meaning', OVERDUE())], '#/');
    await expectPlan(page, sessionLead(1));
    await page.route('**/dictionary/de/*.txt', (route) => route.abort());
    await page.reload();
    await expectPlan(page, sessionLead(1));
  });

  test('while warnings are unknown it states no number, then the right one', async ({ page }) => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/dictionary/de/*.txt', async (route) => {
      await gate;
      await route.continue();
    });
    await seed(page, [FLAGGED, APFEL], [reviewCard('apfel', 'to_meaning', OVERDUE())], '#/');
    await expect(page.getByRole('main').locator('.btn-primary')).toHaveText(t.home.smartReview);
    await expect(page.getByRole('main')).toContainText(t.home.workspace(2));
    await expect(planButton(page)).toHaveCount(0);
    release();
    await expectPlan(page, sessionLead(1));
  });

  test('if the dictionary cannot load, the number matches what a session would ask', async ({ page }) => {
    await page.route('**/dictionary/de/*.txt', (route) => route.abort());
    await seed(page, [FLAGGED, APFEL], [reviewCard('apfel', 'to_meaning', OVERDUE())], '#/');
    await expectPlan(page, sessionLead(2));
  });

  test('a stored result stops applying when a word changes', async ({ page }) => {
    await seed(page, [FLAGGED], [], '#/');
    await expectPlan(page, t.home.flaggedStatus(1));
    await writeTables(page, { words: [{ ...toRecord(FLAGGED), article: 'der', identityKey: 'Geldautomat|der' }] });
    await page.reload();
    await expectPlan(page, sessionLead(1));
  });
});

test.describe('free practice stays apart', () => {
  test('practice works with nothing due and changes no card, right or wrong', async ({ page }) => {
    const later = LATER();
    const seeded = ['to_meaning', 'to_word', 'article'].map((track) => reviewCard('apfel', track, later));
    await seed(page, [APFEL], seeded, '#/');
    await expectPlan(page, t.home.doneStatus);
    await page.getByRole('main').getByRole('link', { name: t.home.freePractice }).click();
    await page.locator('.segmented label').filter({ hasText: new RegExp(`^${t.lang.de.directions.to_meaning}$`) }).click();
    await page.getByRole('button', { name: t.practice.start }).click();
    const before = await cards(page);
    await type(page, 'elma');
    await next(page).catch(() => undefined);
    expect(await cards(page)).toEqual(before);
    expect((await logs(page)).every((log) => log.mode === 'practice')).toBe(true);
    expect((await logs(page)).length).toBeGreaterThan(0);
  });

  test('practising a due card leaves it due', async ({ page }) => {
    const due = OVERDUE();
    await seed(page, [APFEL], [reviewCard('apfel', 'to_meaning', due)], '#/practice');
    await page.locator('.segmented label').filter({ hasText: new RegExp(`^${t.lang.de.directions.to_meaning}$`) }).click();
    await page.getByRole('button', { name: t.practice.start }).click();
    await type(page, 'elma');
    await page.goto('./#/');
    await page.reload();
    await expectPlan(page, sessionLead(1));
    expect((await cards(page))[0]!.fsrs.dueAt).toBe(due);
  });
});

test.describe('dictionary warnings', () => {
  test('held back by default, can be opened to fix, and can be included', async ({ page }) => {
    await seed(page, [FLAGGED, APFEL]);
    await expect(page.getByTestId('practice-flagged')).toContainText(t.practice.flaggedCount(1));
    await expect(page.getByTestId('review-ready')).toHaveText(t.review.ready(1));
    await page.getByRole('button', { name: t.practice.reviewFlagged }).click();
    await expect(page.getByRole('dialog').getByRole('link', { name: /Geldautomat/ })).toHaveAttribute('href', /automat\/edit/);
    await page.getByRole('dialog').getByRole('button', { name: t.common.close }).click();
    await page.getByRole('checkbox', { name: t.practice.includeFlagged }).check();
    await expect(page.getByTestId('review-ready')).toHaveText(t.review.ready(2));
    await page.getByRole('checkbox', { name: t.practice.includeFlagged }).uncheck();
    await page.getByRole('button', { name: t.practice.start }).click();
    await expect(prompt(page)).toHaveText('der Apfel');
  });

  test('a warned word already being studied is still reviewed, with nothing to decide first', async ({ page }) => {
    await seed(page, [FLAGGED], [reviewCard('automat', 'to_meaning', OVERDUE())]);
    await expect(prompt(page)).toHaveText('Geldautomat');
    await expect(page.getByTestId('practice-flagged')).toHaveCount(0);
    await type(page, 'bankamatik');
    // The answer is still honest about the doubt.
    await expect(page.getByRole('button', { name: t.practice.cautionLabel })).toBeVisible();
  });

  test('when included, a disputed article is not presented as fact', async ({ page }) => {
    await seed(page, [FLAGGED]);
    await page.getByRole('checkbox', { name: t.practice.includeFlagged }).check();
    await page.getByRole('button', { name: t.practice.start }).click();
    await expect(prompt(page)).toHaveText('Geldautomat');
    await meetNewWords(page);
    await type(page, 'bankamatik');
    await expect(page.getByRole('button', { name: t.practice.cautionLabel })).toBeVisible();
  });

  test('home says when only warned words are left, rather than calling it done silently', async ({ page }) => {
    await seed(page, [FLAGGED], [], '#/');
    await expectPlan(page, t.home.flaggedStatus(1));
    await page.getByRole('main').getByRole('link', { name: t.home.smartReview }).click();
    await expect(page.getByTestId('practice-flagged')).toBeVisible();
  });
});

test.describe('a dictionary request that fails once', () => {
  // A service worker would answer before the route.
  test.use({ serviceWorkers: 'block' });

  test('still holds back warned words, as after a reload in Safari', async ({ page }) => {
    let failed = false;
    await page.route('**/dictionary/de/lemmas.txt', async (route) => {
      if (failed) return route.continue();
      failed = true;
      return route.abort();
    });
    await seed(page, [FLAGGED, APFEL]);
    await expect(page.getByTestId('practice-flagged')).toContainText(t.practice.flaggedCount(1), { timeout: 15_000 });
    expect(failed).toBe(true);
  });
});

test('works offline once the app has been opened', async ({ page, context, isMobile, browserName }) => {
  test.skip(isMobile, 'Covered on desktop');
  test.skip(browserName === 'webkit', 'Playwright WebKit cannot run service workers offline here');
  await seed(page, [APFEL], [], '#/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.goto('./#/review');
  await page.reload();
  await meetNewWords(page);
  await type(page, 'elma');
  expect(await logs(page)).toHaveLength(1);
  // Free Practice, and a backup, need no connection either.
  await page.goto('./#/practice');
  await page.locator('.segmented label').filter({ hasText: new RegExp(`^${t.lang.de.directions.to_meaning}$`) }).click();
  await page.getByRole('button', { name: t.practice.start }).click();
  await type(page, 'elma');
  expect(await logs(page)).toHaveLength(2);
  await page.goto('./#/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: t.settings.download }).click();
  await download;
  await context.setOffline(false);
});

test.describe('fit and access', () => {
  for (const [width, height, rootPx] of [[320, 568, 16], [320, 568, 32], [390, 844, 16], [844, 390, 16], [667, 375, 16], [1280, 800, 16]] as const) {
    test(`every state fits at ${width}x${height}, ${rootPx}px text`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await setTextSize(page, rootPx);
      await seed(page, [APFEL]);
      await expect(prompt(page)).toBeVisible();
      expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
      await expect(action(page)).toBeInViewport();
      await type(page, 'elma');
      expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
      await expect(action(page)).toBeInViewport();
      await next(page);
      await expect(waiting(page)).toBeVisible();
      expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`every state has no detectable accessibility problems in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const check = async (label: string) => {
        expect(await accessibilityProblems(page), label).toEqual([]);
      };
      await seed(page, [FLAGGED, APFEL]);
      await expect(page.getByTestId('practice-flagged')).toBeVisible();
      await check('warnings');
      await page.getByRole('button', { name: t.practice.start }).click();
      await expect(page.getByTestId('intro-meaning')).toBeVisible();
      await check('introduction');
      await meetNewWords(page);
      await check('question');
      await type(page, 'elma');
      await check('feedback');
      await next(page);
      await expect(waiting(page)).toBeVisible();
      await check('waiting');
      await check('summary');
    });
  }

  test('screen readers hear each question and each result', async ({ page }) => {
    await seed(page, [APFEL]);
    const live = page.getByTestId('practice-announcement');
    await expect(live).toHaveAttribute('role', 'status');
    await expect(live).toHaveText(`${t.lang.de.ask.to_meaning} der Apfel`);
    await expect(field(page)).toHaveAccessibleDescription(`${t.lang.de.ask.to_meaning} der Apfel`);
    await type(page, 'elma');
    await expect(live).toContainText(t.practice.correct);
    await next(page);
    await expect(waiting(page)).toBeVisible();
  });

  for (const [locale, strings] of Object.entries({ en, tr, de })) {
    test.describe(`in the ${locale} interface`, () => {
      test.beforeEach(({ page }) => page.addInitScript((value) => localStorage.setItem('vosli.locale', value), locale));
      const texts = strings.lang.de;
      const named = (page: Page) => expect(heading(page)).toHaveText(strings.home.smartReview);
      const others = (word: Seed, due: string) => ['to_meaning', 'to_word', 'article'].map((track) => reviewCard(word.id, track, track === due ? OVERDUE() : LATER()));

      test('a new word is shown under the heading of Smart Review', async ({ page }) => {
        await seed(page, [DANKE], [], '#/review', false);
        await expect(page.getByTestId('intro-meaning')).toBeVisible();
        await named(page);
      });

      for (const { track, word, question, hidden } of [
        { track: 'to_meaning', word: APFEL, question: `${texts.ask.to_meaning} der Apfel`, hidden: 'elma' },
        { track: 'to_word', word: TUER, question: `${texts.ask.to_word_noun} kapı`, hidden: 'Tür' },
        { track: 'article', word: APFEL, question: `${strings.practice.articleAsk} Apfel`, hidden: 'der Apfel' },
      ]) {
        test(`a ${track} question says what it asks for, never the answer`, async ({ page }) => {
          await seed(page, [word], others(word, track), '#/review', false);
          await expect(page.getByTestId('practice-announcement')).toHaveText(question);
          await expect(page.getByLabel(strings.practice.answerLabel)).toHaveAccessibleDescription(question);
          await named(page);
          // Neither as text nor in an attribute.
          expect(await page.locator('main').innerHTML()).not.toContain(hidden);
        });
      }
    });
  }

  test('Escape ends the session, keeping what was answered', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Uses a keyboard');
    await seed(page, [APFEL, TUER]);
    await type(page, 'bilmem');
    await next(page).catch(() => undefined);
    await page.keyboard.press('Escape');
    await expect(heading(page)).toHaveText(t.review.summaryWaitingTitle);
    expect(await logs(page)).toHaveLength(1);
  });
});

test.describe('autocorrect is really off', () => {
  // The text "off" written as a property is truthy, so a browser with this property would read it as on.
  const isOff = (page: Page, selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      const input = el as HTMLInputElement & { autocorrect?: boolean };
      return !('autocorrect' in input) || input.autocorrect === false;
    });

  test('in the dictionary, the word form and import', async ({ page }) => {
    await seed(page, [APFEL], [], '#/dictionary');
    await expect(page.locator('input[type="search"], input[type="text"]').first()).toBeVisible();
    expect(await isOff(page, 'input[type="search"], input[type="text"]')).toBe(true);
    await page.goto('./#/dictionary/new');
    await expect(page.locator('#word-term')).toBeVisible();
    expect(await isOff(page, '#word-term')).toBe(true);
    await page.goto('./#/import');
    await expect(page.locator('#import-text')).toBeVisible();
    expect(await isOff(page, '#import-text')).toBe(true);
  });

  test('when picking words for a collection', async ({ page }) => {
    await seed(page, [APFEL], [], '#/');
    await writeTables(page, { collections: [{ id: 'g2', kind: 'custom', name: 'Listem', position: 1, sourceId: null, createdAt: 1 }] });
    await page.goto('./#/collections/g2');
    await page.reload();
    await page.getByRole('main').getByRole('button', { name: new RegExp(t.collections.addWords) }).first().click();
    const search = page.getByRole('dialog').locator('input[type="search"], input[type="text"]').first();
    await expect(search).toBeVisible();
    expect(await isOff(page, 'dialog input[type="search"], dialog input[type="text"]')).toBe(true);
  });
});

test('a session passes over words deleted with their collection', async ({ page }) => {
  const problems = pageErrors(page);
  await seed(page, [APFEL, TUER], [reviewCard('apfel', 'to_word', OVERDUE()), reviewCard('tuer', 'to_word', OVERDUE())], '#/');
  await writeTables(page, {
    collections: [{ id: 'g1', kind: 'custom', name: 'Silinecek', position: 0, sourceId: null, createdAt: 1 }],
    collectionMembers: [{ collectionId: 'g1', wordId: 'apfel', addedAt: 1 }, { collectionId: 'g1', wordId: 'tuer', addedAt: 1 }],
  });
  await page.goto('./#/review');
  await page.reload();
  await expect(prompt(page)).toBeVisible(DICTIONARY_LOAD);
  await page.goto('./#/collections/g1');
  await page.getByRole('button', { name: t.collections.deleteCollection }).click();
  await page.getByRole('dialog').getByRole('radio', { name: new RegExp(t.collections.deleteWithWords(1)) }).check();
  await page.getByRole('dialog').getByRole('button', { name: t.collections.deleteForeverConfirm }).click();
  await expect(heading(page)).toHaveText(t.collections.title);
  await page.goto('./#/review');
  await expect(page.getByText(t.practice.emptyTitle)).toBeVisible();
  expect(await cards(page)).toEqual([]);
  expect(problems).toEqual([]);
});
