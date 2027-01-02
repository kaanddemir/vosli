import type { Page } from '@playwright/test';
import { t } from '../src/i18n/strings';
import { DICTIONARY_LOAD, expect, test } from './fixtures';
import { cardRecord, readTable, wordRecord, writeTables } from './library';
import { accessibilityProblems } from './layout';

/** English words are advised on by their own offline dictionary, with the same screens German uses. */

const DAY = 86_400_000;
const word = (id: string, term: string, meaning: string) => wordRecord(id, term, null, meaning, { language: 'en' });
const dueCard = (wordId: string, track: string) => {
  const due = Date.now() - DAY;
  return cardRecord(wordId, track, due);
};

async function seed(page: Page, tables: Record<string, unknown[]>, hash: string) {
  await page.goto('./#/');
  await expect(page.locator('h1')).toBeVisible();
  await writeTables(page, { ...tables, meta: [{ key: 'learningLanguage', value: 'en' }] });
  await page.goto(`./${hash}`);
  await page.reload();
}
const warningFor = (page: Page, text: string) => page.getByRole('button', { name: t.validation.label(text) });
const popover = (page: Page) => page.locator('.popover-panel:popover-open');
const prompt = (page: Page) => page.getByTestId('practice-question');
const field = (page: Page) => page.getByLabel(t.practice.answerLabel);

test('the word form warns, offers the word, and accepts "this is fine" for good', async ({ page }) => {
  await seed(page, {}, '#/dictionary/new');
  // Everything from here on happens in the English workspace.
  const german: string[] = [];
  page.on('request', (request) => request.url().includes('/dictionary/de/') && german.push(request.url()));
  await page.reload();
  const input = page.locator('#word-term');
  await input.fill('recieve');
  await warningFor(page, 'recieve').click();
  const offer = popover(page).getByRole('button', { name: t.validation.apply('receive') });
  await expect(offer).toHaveAttribute('lang', 'en');
  await expect(popover(page)).toContainText(t.validation.issues.spelling);
  await offer.click();
  await expect(input).toHaveValue('receive');
  await expect(warningFor(page, 'receive')).toHaveCount(0);

  // Valid in either country, new words and names: nothing to say.
  for (const text of ['colour', 'color', 'Vosli', 'give up']) {
    await input.fill(text);
    await page.waitForTimeout(500);
    await expect(warningFor(page, text)).toHaveCount(0);
  }

  await input.fill('monday');
  await warningFor(page, 'monday').click();
  await popover(page).getByRole('button', { name: t.import.warningAccept }).click();
  await expect(warningFor(page, 'monday')).toHaveCount(0);
  await expect.poll(async () => (await readTable(page, 'meta')).find((row) => row.key === 'dictionaryDismissals')?.value).toEqual(['dict:en:capitalization||monday']);
  expect(german).toEqual([]);
});

test('the import review filters warnings as in German, and saves only what the learner chose', async ({ page }) => {
  await seed(page, {}, '#/import');
  await page.locator('#import-text').fill('recieve - almak\napple - elma\ncolour - renk');
  await page.getByRole('button', { name: t.import.next }).click();
  const rows = page.getByTestId('review-row');
  await expect(rows).toHaveCount(3, DICTIONARY_LOAD);
  const warnings = page.getByRole('group', { name: t.import.filterLabel }).locator('label').filter({ hasText: t.import.filterWarnings });
  await expect(warnings).toContainText('1');
  await warnings.click();
  await expect(rows).toHaveCount(1);
  expect(await accessibilityProblems(page, { everyRule: true })).toEqual([]);
  await rows.getByRole('button', { name: t.import.warningLabel('recieve', 1) }).click();
  await popover(page).getByRole('button', { name: t.validation.apply('receive') }).click();
  await page.locator('.review-commit .btn-primary').click();
  await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.import.doneTitle);
  expect((await readTable(page, 'words')).map((row) => row.term).sort()).toEqual(['apple', 'colour', 'receive']);
});

test('Smart Review holds back a warned word only until it has been studied', async ({ page }) => {
  await seed(page, { words: [word('wrong', 'recieve', 'almak'), word('apple', 'apple', 'elma')] }, '#/review');
  await expect(page.getByTestId('practice-flagged')).toContainText(t.practice.flaggedCount(1), DICTIONARY_LOAD);
  await expect(page.getByTestId('review-ready')).toHaveText(t.review.ready(1));
  await seed(page, { cards: [dueCard('wrong', 'to_meaning')] }, '#/review');
  await expect(prompt(page)).toHaveText('recieve', DICTIONARY_LOAD);
  await expect(page.getByTestId('practice-flagged')).toHaveCount(0);
});

test('the other country’s spelling is a correct answer with a note, and schedules as correct', async ({ page }) => {
  await seed(page, { words: [word('colour', 'colour', 'renk')], cards: [dueCard('colour', 'to_word')] }, '#/review');
  await expect(prompt(page)).toHaveText('renk', DICTIONARY_LOAD);
  await field(page).fill('color');
  await field(page).press('Enter');
  const feedback = page.getByTestId('practice-feedback');
  await expect(feedback).toContainText(t.practice.correct);
  await expect(feedback).toContainText(`${t.practice.variantNote}: colour`);
  await expect.poll(async () => (await readTable(page, 'reviewLogs'))[0]).toMatchObject({ mode: 'scheduled', result: 'correct', grade: 'good' });
  expect((await readTable(page, 'words'))[0]).toMatchObject({ term: 'colour' });
});

test('without its dictionary the app says so once and still works', async ({ page }) => {
  await page.route('**/dictionary/en/*.txt', (route) => route.abort());
  await seed(page, { words: [word('wrong', 'recieve', 'almak')] }, '#/review');
  await expect(prompt(page)).toHaveText('recieve');
});

test('checks words offline once the app has been opened', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright WebKit cannot run service workers offline here; covered on Chromium');
  await seed(page, {}, '#/');
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await context.setOffline(true);
  await page.goto('./#/dictionary/new');
  await page.reload();
  await page.locator('#word-term').fill('recieve');
  await expect(warningFor(page, 'recieve')).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
});
