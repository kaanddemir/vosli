import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { en } from '../src/i18n/en';
import { starterSize } from '../src/data/starter';
import { formatCountIn } from '../src/i18n/format';
import { de } from '../src/i18n/de';
import { tr } from '../src/i18n/tr';
import { expect, learnEnglish, showAll, test } from './fixtures';

const STARTER_SIZE = starterSize('de');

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

const starterRow = (page: Page) => page.getByRole('main').getByRole('button', { name: new RegExp(`^${en.starter.names.a1}`) });
const starterLink = (page: Page) => page.getByRole('main').getByRole('link', { name: new RegExp(`^${en.starter.names.a1}`) });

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
  const dialog = page.getByRole('dialog', { name: en.starter.names.a1 });
  await expect(dialog).toContainText(en.starter.note);
  await dialog.getByRole('button', { name: en.common.cancel }).click();
  await expect(dialog).toHaveCount(0);
  expect(await count(page, 'words')).toBe(0);
  expect(await count(page, 'groups')).toBe(0);

  // Agreeing adds it once, as an ordinary list, and opens it.
  await starterRow(page).click();
  await page.getByTestId('starter-add').click();
  await expect(page.locator('h1')).toHaveText(en.starter.names.a1);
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
  await expect(page.locator('h1')).toHaveText(en.starter.names.a1);
  // One Apfel, with the learner's own meaning, now also in the list.
  expect(await count(page, 'words', 'de')).toBe(STARTER_SIZE);
  await expect(page.getByText('my own apple')).toBeVisible();
});

test('A2 and B1 are lists of their own: any one can be added alone, and only its offer goes', async ({ page }) => {
  await page.goto('./#/collections');
  const rows = page.getByRole('main').locator('.list-item');
  const levels = ['a1', 'a2', 'b1'] as const;
  await expect(rows).toHaveText(levels.map((level) => `${en.starter.names[level]}${formatCountIn('en', starterSize('de', level))}`));
  await rows.nth(2).getByRole('button').click();
  const dialog = page.getByRole('dialog', { name: en.starter.names.b1 });
  await expect(dialog).toContainText(en.lang.de.starterSupport(starterSize('de', 'b1'), 'B1'));
  await dialog.getByRole('radio', { name: 'Türkçe' }).check();
  await page.getByTestId('starter-add').click();
  await expect(page.locator('h1')).toHaveText(en.starter.names.b1);
  expect(await count(page, 'words', 'de')).toBe(starterSize('de', 'b1'));
  await page.goto('./#/collections');
  await expect(page.getByRole('main').getByRole('link', { name: new RegExp(`^${en.starter.names.b1}`) })).toHaveCount(1);
  await expect(page.getByRole('main').locator('.list-item').getByRole('button')).toHaveText([/^A1/, /^A2/]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`three offers fit at 320px with 200% text, and are accessible, ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('./#/collections');
    await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
    const rows = page.getByRole('main').locator('.list-item').getByRole('button');
    await expect(rows).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    for (const row of await rows.all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  });
}

test('a set can be added offline', async ({ page, context }) => {
  await page.goto('./#/collections');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await context.setOffline(true);
  await page.getByRole('main').getByRole('button', { name: new RegExp(`^${en.starter.names.a2}`) }).click();
  await page.getByTestId('starter-add').click();
  await expect(page.locator('h1')).toHaveText(en.starter.names.a2);
  expect(await count(page, 'words', 'de')).toBe(starterSize('de', 'a2'));
});

test.describe('in the English workspace', () => {
  const inLocale = (page: Page, locale: string) => page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
  const openOffer = async (page: Page) => {
    await page.goto('./#/collections');
    await page.reload();
    await starterRow(page).click();
    return page.getByRole('dialog', { name: en.starter.names.a1 });
  };
  const meaningsOf = (page: Page, lemma: string) =>
    page.evaluate(
      (wanted) =>
        new Promise<string[]>((resolve, reject) => {
          const request = indexedDB.open('vosli');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const read = request.result.transaction('words').objectStore('words').getAll();
            read.onsuccess = () => {
              request.result.close();
              resolve((read.result as { language: string; lemma: string; meanings: { text: string }[] }[]).find((word) => word.language === 'en' && word.lemma === wanted)!.meanings.map(({ text }) => text));
            };
          };
        }),
      lemma,
    );

  test('an English interface leaves the meaning language open, and guesses nothing', async ({ page }) => {
    await learnEnglish(page);
    const dialog = await openOffer(page);
    await expect(starterRow(page).locator('.row-value')).toHaveText(formatCountIn('en', starterSize('en')));
    await expect(dialog).toContainText(en.lang.en.starterSupport(starterSize('en'), 'A1'));
    const group = dialog.getByRole('group', { name: en.starter.meanings });
    await expect(group.getByRole('radio')).toHaveCount(2);
    await expect(group.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(page.getByTestId('starter-add')).toBeDisabled();
    await expect(group.getByText('Türkçe')).toHaveAttribute('lang', 'tr');
    await expect(group.getByText('Deutsch')).toHaveAttribute('lang', 'de');
    expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);

    await group.getByRole('radio', { name: 'Deutsch' }).check();
    await page.getByTestId('starter-add').click();
    await expect(page.locator('h1')).toHaveText(en.starter.names.a1);
    expect(await count(page, 'words', 'en')).toBe(starterSize('en'));
    expect(await count(page, 'words', 'de')).toBe(0);
    expect(await count(page, 'cards')).toBe(0);
    expect(await meaningsOf(page, 'house')).toEqual(['Haus']);
    await page.goto('./#/collections');
    await expect(starterLink(page)).toHaveCount(1);
    await expect(starterRow(page)).toHaveCount(0);
  });

  test('adding the English list leaves the German one, its words and its offer as they were', async ({ page }) => {
    await page.goto('./#/collections');
    await starterRow(page).click();
    await page.getByTestId('starter-add').click();
    await expect(page.locator('h1')).toHaveText(en.starter.names.a1);
    await learnEnglish(page);
    await inLocale(page, 'tr');
    await openOffer(page);
    await page.getByTestId('starter-add').click();
    await expect(page.locator('h1')).toHaveText(en.starter.names.a1);
    expect(await count(page, 'words', 'de')).toBe(STARTER_SIZE);
    expect(await count(page, 'words', 'en')).toBe(starterSize('en'));
    expect(await count(page, 'groups')).toBe(2);
  });

  test('an empty Home offers it too, and its words can be practised at once', async ({ page }) => {
    await learnEnglish(page);
    await inLocale(page, 'tr');
    await page.goto('./#/');
    await page.reload();
    await page.getByRole('button', { name: tr.starter.homeOffer }).click();
    await page.getByTestId('starter-add').click();
    await expect(page.locator('h1')).toHaveText(tr.starter.names.a1);
    // Nothing in it is held back or marked, so Smart Review starts straight away.
    await page.goto('./#/dictionary');
    await expect(page.getByText('about', { exact: true })).toBeVisible();
    await showAll(page, tr.common.more);
    await expect(page.getByText('good morning', { exact: true })).toBeVisible();
    await page.goto('./#/review');
    await expect(page.getByTestId('practice-question')).toBeVisible();
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`the question fits at 320px with 200% text, keyboard-ready, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.emulateMedia({ colorScheme: scheme });
      await learnEnglish(page);
      await page.goto('./#/collections');
      await page.reload();
      await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
      await starterRow(page).click();
      const dialog = page.getByRole('dialog', { name: en.starter.names.a1 });
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      for (const label of await dialog.locator('.segmented label').all()) {
        const box = (await label.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      await dialog.getByRole('radio', { name: 'Türkçe' }).focus();
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowRight');
      await expect(dialog.getByRole('radio', { name: 'Deutsch' })).toBeChecked();
      const add = page.getByTestId('starter-add');
      await add.scrollIntoViewIfNeeded();
      await expect(add).toBeInViewport();
      await expect(add).toBeEnabled();
      expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
    });
  }
});

/** Both lists, in every interface language: the same question, opened on the interface language where the list has it, and either answer respected. */
test.describe('the meaning language', () => {
  const NAMES = { tr: 'Türkçe', en: 'English', de: 'Deutsch' } as const;
  const LISTS = [
    { learning: 'de', lemma: 'Haus', options: { tr: 'ev', en: 'house' } },
    { learning: 'en', lemma: 'house', options: { tr: 'ev', de: 'Haus' } },
  ] as const;
  const INTERFACES = { en, tr, de } as const;

  for (const { learning, lemma, options } of LISTS) {
    for (const [locale, strings] of Object.entries(INTERFACES)) {
      for (const [choice, meaning] of Object.entries(options) as [keyof typeof NAMES, string][]) {
        test(`${learning} list in a ${locale} interface, with ${choice} meanings`, async ({ page }) => {
          await page.goto('./#/');
          await expect(page.locator('h1')).toBeVisible();
          if (learning === 'en') await learnEnglish(page);
          await page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
          await page.goto('./#/collections');
          await page.reload();
          await page.getByRole('main').getByRole('button', { name: new RegExp(`^${strings.starter.names.a1}`) }).click();
          const group = page.getByRole('dialog', { name: strings.starter.names.a1 }).getByRole('group', { name: strings.starter.meanings });
          await expect(group.locator('label')).toHaveText(Object.keys(options).map((option) => NAMES[option as keyof typeof NAMES]));
          const preset = locale in options ? [NAMES[locale as keyof typeof NAMES]] : [];
          await expect(group.locator('label:has(input:checked)')).toHaveText(preset);
          await expect(page.getByTestId('starter-add')).toBeEnabled({ enabled: preset.length > 0 });
          await group.getByRole('radio', { name: NAMES[choice] }).check();
          await page.getByTestId('starter-add').click();
          await expect(page.locator('h1')).toHaveText(strings.starter.names.a1);
          const saved = await page.evaluate(
            ([wanted, language]) =>
              new Promise<string[]>((resolve) => {
                const request = indexedDB.open('vosli');
                request.onsuccess = () => {
                  const read = request.result.transaction('words').objectStore('words').getAll();
                  read.onsuccess = () => {
                    request.result.close();
                    resolve((read.result as { language: string; lemma: string; meanings: { text: string }[] }[]).find((word) => word.language === language && word.lemma === wanted)!.meanings.map(({ text }) => text));
                  };
                };
              }),
            [lemma, learning] as const,
          );
          expect(saved).toEqual([meaning]);
          expect(await count(page, 'words', learning)).toBe(starterSize(learning));
          expect(await count(page, 'cards')).toBe(0);
        });
      }
    }
  }
});
