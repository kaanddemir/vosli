import type { Page } from '@playwright/test';
import { en } from '../src/i18n/en';
import { STARTER_SIZE } from '../src/data/starter';
import { formatCountIn } from '../src/i18n/format';
import { expect, learnEnglish, test } from './fixtures';

/** A1 Essentials in Collections: there from the first visit, added only when the learner agrees, and only once. */

const count = (page: Page, table: string, language?: string) =>
  page.evaluate(
    ([name, lang]) =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('vosli');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const read = request.result.transaction(name!).objectStore(name!).getAll();
          read.onsuccess = () => {
            request.result.close();
            resolve((read.result as { language?: string }[]).filter((row) => !lang || row.language === lang).length);
          };
        };
      }),
    [table, language] as const,
  );

const starterRow = (page: Page) => page.getByRole('main').getByRole('button', { name: new RegExp(`^${en.starter.name}`) });
const starterLink = (page: Page) => page.getByRole('main').getByRole('link', { name: new RegExp(`^${en.starter.name}`) });

test('a German learner with no lists meets A1 Essentials as a list, and nothing is added until they agree', async ({ page }) => {
  await page.goto('./#/collections');
  // Not empty: the list is there, among the learner's own lists, with its size, like any other.
  await expect(page.getByText(en.collections.emptyTitle)).toHaveCount(0);
  await expect(page.getByRole('main').locator('.list-label')).toHaveText([en.collections.kinds.custom]);
  await expect(starterRow(page)).toBeVisible();
  await expect(starterRow(page).locator('.row-value')).toHaveText(formatCountIn('en', STARTER_SIZE));
  await expect(starterRow(page).locator('.row-chevron')).toBeVisible();
  await expect(page.getByRole('button', { name: en.collections.create })).toBeVisible();
  expect(await count(page, 'words')).toBe(0);

  // Opening asks first. Cancel adds nothing, and the list is still offered.
  await starterRow(page).click();
  const dialog = page.getByRole('dialog', { name: en.starter.name });
  await expect(dialog).toContainText(en.starter.note);
  await dialog.getByRole('button', { name: en.common.cancel }).click();
  await expect(dialog).toHaveCount(0);
  expect(await count(page, 'words')).toBe(0);
  expect(await count(page, 'groups')).toBe(0);

  // Agreeing adds it once, as an ordinary list, and opens it.
  await starterRow(page).click();
  await page.getByTestId('starter-add').click();
  await expect(page.locator('h1')).toHaveText(en.starter.name);
  expect(await count(page, 'words', 'de')).toBe(STARTER_SIZE);
  expect(await count(page, 'groups')).toBe(1);
  expect(await count(page, 'cards')).toBe(0);
  await page.goto('./#/collections');
  await expect(starterLink(page)).toHaveCount(1);
  await expect(starterRow(page)).toHaveCount(0);
  await expect(starterLink(page).locator('.row-value')).toHaveText(formatCountIn('en', STARTER_SIZE));
});

test('a learner who already has words and lists keeps them, and the shared words are not duplicated', async ({ page }) => {
  await page.goto('./#/dictionary/new');
  await page.locator('#word-german').fill('Apfel');
  await page.getByRole('radio', { name: 'der', exact: true }).check();
  await page.locator('#word-turkish').fill('my own apple');
  await page.locator('form button[type="submit"]').click();
  await expect(page).not.toHaveURL(/new$/);
  await page.goto('./#/collections');
  await starterRow(page).click();
  await page.getByTestId('starter-add').click();
  await expect(page.locator('h1')).toHaveText(en.starter.name);
  // One Apfel, with the learner's own meaning, now also in the list.
  expect(await count(page, 'words', 'de')).toBe(STARTER_SIZE);
  await expect(page.getByText('my own apple')).toBeVisible();
});

test('the English workspace has no German starter list and stays as it was', async ({ page }) => {
  await learnEnglish(page);
  await page.goto('./#/collections');
  await page.reload();
  await expect(page.getByText(en.collections.emptyTitle)).toBeVisible();
  await expect(starterRow(page)).toHaveCount(0);
});
