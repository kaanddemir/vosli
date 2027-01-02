import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readTable, wordRecord, writeTables } from './library';
import { accessibilityProblems, sidewaysScroll } from './layout';
import { t } from '../src/i18n/strings';

const word = (id: string, term: string, meaning: string, favorite = false) => wordRecord(id, term, null, meaning, { favoritedAt: favorite ? 1 : null });
const DAY = 86_400_000;
const card = (wordId: string) => ({ wordId, track: 'to_meaning', fsrs: { stability: 5, difficulty: 5, dueAt: 2 * DAY, lastReviewAt: DAY, lastReviewDay: 1, state: 2, learningStep: 0 }, schedulerVersion: 'vosli-v1/FSRS-6/ts-fsrs@6.0.0' });
const member = (collectionId: string, wordId: string) => ({ collectionId, wordId, addedAt: 1 });

const SEED = {
  words: [word('apfel', 'Apfel', 'elma', true), word('baum', 'Baum', 'ağaç'), word('haus', 'Haus', 'ev', true), word('tisch', 'Tisch', 'masa')],
  cards: [card('apfel'), card('baum')],
  reviewLogs: [{ id: 'log-1', wordId: 'apfel', track: 'to_meaning', at: DAY }, { id: 'log-2', wordId: 'baum', track: 'to_meaning', at: DAY }],
  collections: [{ id: 'g1', kind: 'pdf', name: 'Dosya', position: 0, sourceId: 's1', createdAt: 1 }, { id: 'g2', kind: 'custom', name: 'Listem', position: 1, sourceId: null, createdAt: 1 }],
  collectionMembers: [member('g1', 'apfel'), member('g2', 'apfel'), member('g1', 'baum')],
  sources: [{ id: 's1', fileName: 'ders.pdf', fileHash: 'h', importedAt: 1 }],
};

const read = <T = Record<string, string>,>(page: Page, table: string) =>
  readTable<T>(page, table);

const ids = async (page: Page, table: string, key = 'id') => (await read(page, table)).map((row) => row[key]).sort();

const main = (page: Page) => page.getByRole('main');
const enter = (page: Page) => main(page).getByRole('button', { name: t.common.select, exact: true }).click();
const box = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(name) });
const count = (page: Page) => main(page).locator('.selection-count');
const toggleAll = (page: Page, name: string) => main(page).getByRole('button', { name }).click();
const remove = (page: Page) => main(page).getByRole('button', { name: t.common.delete, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const confirm = (page: Page) => dialog(page).getByRole('button', { name: t.collections.deleteForeverConfirm }).click();
const search = (page: Page, text: string) => page.getByLabel(t.dictionary.searchLabel).fill(text);
const favorites = (page: Page) => page.locator('.segmented label').filter({ hasText: t.dictionary.filterFavorites }).click();

test.beforeEach(async ({ page }) => {
  await page.goto('./#/dictionary');
  await expect(page.locator('h1')).toHaveText(t.dictionary.title);
  await writeTables(page, SEED);
  await page.reload();
  await expect(page.getByRole('link', { name: /Apfel/ })).toBeVisible();
});

test('Select sits just before add, and becomes Cancel with focus kept', async ({ page }) => {
  const names = await main(page).locator('.header-buttons > *').evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label') ?? element.textContent));
  expect(names).toEqual([t.lang.de.meaningFirst, t.dictionary.hideAnswers, t.common.select, t.dictionary.addWord]);
  // From the keyboard, because Safari gives a clicked button no focus to keep.
  await main(page).getByRole('button', { name: t.common.select, exact: true }).focus();
  await page.keyboard.press('Enter');
  const cancel = main(page).getByRole('button', { name: t.common.cancel, exact: true });
  await expect(cancel).toBeFocused();
  await expect(remove(page)).toBeDisabled();
  await expect(count(page)).toHaveText(t.common.selected(0));
  await cancel.click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Apfel/ })).toBeVisible();
});

test('one, then several, by mouse and keyboard', async ({ page }) => {
  await enter(page);
  await box(page, 'Apfel').click();
  await expect(count(page)).toHaveText(t.common.selected(1));
  await box(page, 'Baum').focus();
  await page.keyboard.press('Space');
  await expect(count(page)).toHaveText(t.common.selected(2));
  await box(page, 'Apfel').click();
  await expect(count(page)).toHaveText(t.common.selected(1));
});

test('select all takes every result, including rows not yet on the page', async ({ page }) => {
  await writeTables(page, { words: Array.from({ length: 130 }, (_, i) => word(`w${i}`, `Wort${i}`, `kelime${i}`)) });
  await page.reload();
  await enter(page);
  await expect(page.getByRole('checkbox')).toHaveCount(100);
  await toggleAll(page, t.common.selectAll);
  await expect(count(page)).toHaveText(t.common.selected(134));
  await toggleAll(page, t.common.clearSelection);
  await expect(count(page)).toHaveText(t.common.selected(0));
});

test('select all follows the search, and clearing removes only what is shown', async ({ page }) => {
  await enter(page);
  await box(page, 'Tisch').click();
  // Finds Apfel (elma) and Haus (ev), not Tisch.
  await search(page, 'e');
  await expect(box(page, 'Haus')).toBeVisible();
  await expect(box(page, 'Tisch')).toHaveCount(0);
  const shown = await page.getByRole('checkbox').count();
  await toggleAll(page, t.common.selectAll);
  const inSearch = await page.getByRole('checkbox', { checked: true }).count();
  expect(inSearch).toBe(shown);
  await toggleAll(page, t.common.clearSelection);
  await search(page, '');
  await expect(box(page, 'Tisch')).toBeChecked();
});

test('select all follows the Favorites filter', async ({ page }) => {
  await enter(page);
  await favorites(page);
  await expect(page.getByRole('checkbox')).toHaveCount(2);
  await toggleAll(page, t.common.selectAll);
  await expect(count(page)).toHaveText(t.common.selected(2));
  await remove(page).click();
  await expect(dialog(page)).toContainText(t.dictionary.bulkDeleteTitle(2));
  await expect(dialog(page).getByTestId('delete-hidden')).toHaveCount(0);
  await confirm(page);
  await expect(page.getByText(t.dictionary.noFavorites)).toBeVisible();
  expect(await ids(page, 'words')).toEqual(['baum', 'tisch']);
});

test('the dialog says when chosen words are out of sight', async ({ page }) => {
  await enter(page);
  await box(page, 'Tisch').click();
  await box(page, 'Apfel').click();
  await search(page, 'Apfel');
  await remove(page).click();
  await expect(dialog(page)).toContainText(t.dictionary.bulkDeleteTitle(2));
  await expect(dialog(page).getByTestId('delete-hidden')).toHaveText(t.dictionary.bulkDeleteHidden(1));
});

test('cancelling deletes nothing and keeps the selection', async ({ page }) => {
  await enter(page);
  await box(page, 'Apfel').click();
  await remove(page).click();
  await expect(dialog(page)).toContainText(t.dictionary.bulkDeleteBody);
  await expect(dialog(page).getByRole('button', { name: t.common.cancel })).toBeFocused();
  expect(await accessibilityProblems(page, { within: 'dialog' })).toEqual([]);
  await dialog(page).getByRole('button', { name: t.common.cancel }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(box(page, 'Apfel')).toBeChecked();
  expect(await ids(page, 'words')).toEqual(['apfel', 'baum', 'haus', 'tisch']);
});

test('confirming removes the words with everything of theirs, from every collection, and nothing else', async ({ page }) => {
  await enter(page);
  await box(page, 'Apfel').click();
  await remove(page).click();
  await expect(dialog(page)).toContainText(t.dictionary.bulkDeleteTitle(1));
  await confirm(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Apfel/ })).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: t.common.select, exact: true })).toBeFocused();
  expect(await ids(page, 'words')).toEqual(['baum', 'haus', 'tisch']);
  expect(await ids(page, 'cards', 'wordId')).toEqual(['baum']);
  expect(await ids(page, 'reviewLogs', 'wordId')).toEqual(['baum']);
  expect(await ids(page, 'collectionMembers', 'wordId')).toEqual(['baum']);
  expect(await ids(page, 'collections')).toEqual(['g1', 'g2']);
  expect(await ids(page, 'sources')).toEqual(['s1']);

  await page.goto('./#/collections');
  await expect(page.getByRole('link', { name: /Listem/ })).toContainText('0');
  await expect(page.getByRole('link', { name: /Dosya/ })).toContainText('1');
  await page.goto('./#/');
  await expect(page.locator('.today-support')).not.toHaveText(t.home.workspace(0));
});

test('deleting every word leads to the empty state and an empty Home', async ({ page }) => {
  await enter(page);
  await toggleAll(page, t.common.selectAll);
  await remove(page).click();
  await confirm(page);
  await expect(page.getByText(t.dictionary.emptyTitle)).toBeVisible();
  await page.goto('./#/');
  await expect(page.locator('.today-support')).toHaveText(t.home.workspace(0));
});

test('a failure changes nothing and says so', async ({ page }) => {
  await enter(page);
  await box(page, 'Apfel').click();
  await box(page, 'Haus').click();
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function failing(key: IDBValidKey | IDBKeyRange) {
      if (key === 'haus') throw new DOMException('blocked', 'UnknownError');
      return original.call(this, key);
    };
  });
  await remove(page).click();
  await confirm(page);
  await expect(dialog(page).getByRole('alert')).toHaveText(t.collections.deleteFailed);
  expect(await ids(page, 'words')).toEqual(['apfel', 'baum', 'haus', 'tisch']);
  expect(await ids(page, 'cards', 'wordId')).toEqual(['apfel', 'baum']);
  expect(await read(page, 'reviewLogs')).toHaveLength(2);
  expect(await read(page, 'collectionMembers')).toHaveLength(3);
  await dialog(page).getByRole('button', { name: t.common.cancel }).click();
  await expect(box(page, 'Apfel')).toBeChecked();
});

test('selection mode has no accessibility problems, in either theme', async ({ page }) => {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.reload();
    await enter(page);
    await box(page, 'Apfel').click();
    expect(await accessibilityProblems(page, { within: 'main' })).toEqual([]);
  }
});

for (const width of [320, 390]) {
  test(`the toolbar fits at ${width}px and stays while the list scrolls`, async ({ page }) => {
    await writeTables(page, { words: Array.from({ length: 40 }, (_, i) => word(`w${i}`, `Wort${i}`, `kelime${i}`)) });
    await page.setViewportSize({ width, height: 640 });
    await page.reload();
    await enter(page);
    await box(page, 'Apfel').click();
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    await page.evaluate(() => scrollTo(0, 900));
    await expect(remove(page)).toBeInViewport({ ratio: 1 });
    expect((await remove(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
}
