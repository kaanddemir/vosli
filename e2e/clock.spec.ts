import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { accessibilityProblems, setTextSize } from './layout';
import { cardRecord, readLibrary, readTable, wordRecord, writeTables } from './library';
import { studyDayOf } from '../src/core/studyDay';
import { SCHEDULER_VERSION } from '../src/core/scheduling/fsrs';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { t } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { uuid } from '../tests/support/ids';

/** Answers dated by a clock set ahead: nothing moves until the learner says today's date is right. */

const DAY = 86_400_000;
const [apfel, haus] = [uuid('apfel'), uuid('haus')];

async function seeded(page: Page, ahead: number) {
  await page.goto('./#/');
  await expect(page.locator('h1')).toBeVisible();
  const at = Date.now() + ahead;
  const log = { id: uuid('log'), mode: 'scheduled', wordId: apfel, track: 'to_meaning', at, day: studyDayOf(at), result: 'correct', grade: 'good', wasNew: true, schedulerVersion: SCHEDULER_VERSION };
  await writeTables(page, { words: [wordRecord(apfel, 'Apfel', 'der', 'elma'), wordRecord(haus, 'Haus', 'das', 'ev')], cards: [cardRecord(haus, 'to_meaning', Date.now() + 9 * DAY)], reviewLogs: [log] });
  await page.reload();
  await expect(page.getByTestId('home-workspace')).toHaveText(t.home.workspace(2));
}
const offer = (page: Page) => page.getByRole('main').getByRole('button', { name: t.clock.offer });
const dialog = (page: Page) => page.getByRole('dialog', { name: t.clock.title });

test('is not offered for answers up to a day ahead', async ({ page }) => {
  await seeded(page, DAY - 60_000);
  await expect(offer(page)).toHaveCount(0);
});

test('shows this device’s date, and cancelling changes nothing', async ({ page }) => {
  await seeded(page, 365 * DAY);
  const before = await readLibrary(page);
  await offer(page).click();
  await expect(dialog(page)).toContainText(t.clock.body);
  await expect(dialog(page)).toContainText(t.clock.wrong);
  await expect(dialog(page)).toContainText(t.clock.safetyCopy);
  // Only what there is to repair is counted: one answer, and no word.
  await expect(dialog(page)).toContainText(t.clock.answers);
  await expect(dialog(page)).not.toContainText(t.clock.words);
  await expect(dialog(page).getByTestId('clock-today')).toHaveText(new RegExp(String(new Date().getFullYear())));
  await expect(dialog(page).getByRole('button', { name: t.common.cancel })).toBeFocused();
  expect(await accessibilityProblems(page, { within: 'dialog', everyRule: false })).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(offer(page)).toBeFocused();
  expect(await readLibrary(page)).toEqual(before);
});

test('a confirmed repair saves a backup, moves the answers and starts over on Home', { tag: '@smoke' }, async ({ page, isMobile }) => {
  test.skip(isMobile, 'Downloads differ on mobile emulation; covered on desktop and by unit tests');
  await seeded(page, 365 * DAY);
  const [log] = await readTable(page, 'reviewLogs');
  await offer(page).click();
  const start = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('button', { name: t.clock.confirm }).click()]);
  expect(download.suggestedFilename()).toMatch(/^vosli-backup-before-repair-/);
  await expect(page.getByRole('status').filter({ hasText: t.clock.done })).toBeVisible();
  await expect(offer(page)).toHaveCount(0);
  const [moved] = (await readTable(page, 'reviewLogs')) as { at: number; day: number }[];
  expect(moved).toEqual({ ...log, at: moved!.at, day: studyDayOf(moved!.at) });
  expect(moved!.at).toBeGreaterThanOrEqual(start);
  expect(moved!.at).toBeLessThanOrEqual(Date.now());
  expect(await readTable(page, 'cards')).toHaveLength(1);
});

for (const [locale, text] of [['en', en], ['tr', tr], ['de', de]] as const) {
  test(`fits at 320px with 200% text, ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seeded(page, 365 * DAY);
    await page.evaluate((value) => {
      localStorage.setItem('vosli.locale', value);
      localStorage.setItem('vosli.theme', value === 'de' ? 'dark' : 'light');
    }, locale);
    await page.reload();
    await setTextSize(page, 32);
    await page.getByRole('main').getByRole('button', { name: text.clock.offer }).click();
    const open = page.getByRole('dialog', { name: text.clock.title });
    await expect(open).toBeVisible();
    expect(await open.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await open.getByRole('button', { name: text.clock.confirm }).scrollIntoViewIfNeeded();
    await expect(open.getByRole('button', { name: text.clock.confirm })).toBeInViewport();
    expect(await accessibilityProblems(page, { within: 'dialog', everyRule: false })).toEqual([]);
  });
}
