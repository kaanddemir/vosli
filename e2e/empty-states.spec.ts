import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { setLearningLanguage, wordRecord, writeTables } from './library';
import { setTextSize, accessibilityProblems, atEachSize, downScroll, settled, sidewaysScroll, type Size } from './layout';
import { t } from '../src/i18n/strings';

const SCREENS = [
  { hash: '#/dictionary', title: t.dictionary.emptyTitle, support: t.dictionary.emptySupport, primary: t.dictionary.addWord },
  { hash: '#/collections', title: t.collections.emptyTitle, support: t.collections.emptySupport, primary: t.collections.create },
];

/** German and English offer A1 Essentials in Collections, so its empty state is met in the Other workspace, which has no starter set. */
const learnOther = (page: Page) =>
  setLearningLanguage(page, 'other');

const open = async (page: Page, hash: string, title: string) => {
  await page.goto(`./${hash}`);
  if (hash === '#/collections') {
    await expect(page.locator('h1')).toBeVisible();
    await learnOther(page);
  }
  await page.reload();
  await expect(page.getByText(title)).toBeVisible();
  await settled(page);
};

for (const { hash, title, support, primary } of SCREENS) {
  test(`${hash} greets with the fox, the text and clear actions`, async ({ page }) => {
    await open(page, hash, title);
    await expect(page.locator('.empty-fox')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByText(support)).toBeVisible();
    await expect(page.getByRole('main').locator('.empty-actions .btn-primary')).toHaveText(primary);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`${hash} has no accessibility problems in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, hash, title);
      expect(await accessibilityProblems(page, { within: 'main' })).toEqual([]);
    });
  }

  test(`${hash} fits every phone`, async ({ page }) => {
    await open(page, hash, title);
    await atEachSize(page, [[320, 568], [390, 844], [667, 375]], async (size) => {
      expect.soft(await sidewaysScroll(page), size).toBeLessThanOrEqual(0);
      const art = (await page.locator('.empty-fox').boundingBox())!;
      expect.soft(art.width, size).toBeLessThanOrEqual(220);
      const text = (await page.getByText(title).boundingBox())!;
      expect.soft(text.y, size).toBeGreaterThanOrEqual(art.y + art.height - 12);
    });
  });
}

test('the letters in the book belong to the learning language, whatever the interface language', async ({ page }) => {
  const letters = () => page.locator('.empty-fox-letter').allTextContents();
  await open(page, '#/dictionary', t.dictionary.emptyTitle);
  expect(await letters()).toEqual(['ä', 'ß']);
  // An English workspace with a German interface: the letters follow what is learned.
  await page.evaluate(() => localStorage.setItem('vosli.locale', 'de'));
  await setLearningLanguage(page, 'en');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('.empty-fox')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(letters).toEqual(['A', 'Z']);
  const [left, right] = await page.locator('.empty-fox-letter').evaluateAll((items) => items.map((item) => [item.getAttribute('x'), item.getAttribute('y'), item.getAttribute('transform')]));
  // One on each page, the same distance from the fold.
  expect(left).toEqual(['74', '116', null]);
  expect(right).toEqual(['146', '116', null]);
});

for (const { hash, title, back } of [
  { hash: '#/collections/none', title: t.collections.notFound, back: t.nav.collections },
  { hash: '#/dictionary/none', title: t.dictionary.notFound, back: t.nav.dictionary },
  { hash: '#/dictionary/none/edit', title: t.dictionary.notFound, back: t.nav.dictionary },
]) {
  test(`${hash} says what is missing under the searching fox, and leads back`, async ({ page }) => {
    await page.goto(`./${hash}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.locator('.empty .empty-fox')).toHaveCount(1);
    await expect(page.locator('main').getByRole('link', { name: back })).toBeVisible();
  });
}

const centerGap = (page: Page) =>
  page.evaluate(() => {
    const empty = document.querySelector('.empty')!;
    const items = [...empty.children].map((el) => el.getBoundingClientRect());
    const top = Math.min(...items.map((box) => box.top));
    const bottom = Math.max(...items.map((box) => box.bottom));
    const above = (document.querySelector('.search') ?? document.querySelector('.page-header'))!.getBoundingClientRect().bottom;
    const main = document.querySelector('main')!;
    const below = main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom);
    return { spaceAbove: top - above, spaceBelow: below - bottom, scroll: document.documentElement.scrollHeight - innerHeight };
  });

for (const { hash, title } of SCREENS) {
  test(`${hash} rests in the middle of the space below the header on a large screen`, async ({ page }) => {
    await open(page, hash, title);
    await atEachSize(page, [[1440, 900], [1100, 700], [2560, 1300]], async (size) => {
      const { spaceAbove, spaceBelow, scroll } = await centerGap(page);
      // The gap between the header and the content adds to the space above.
      expect.soft(Math.abs(spaceAbove - spaceBelow), size).toBeLessThanOrEqual(26);
      expect.soft(spaceAbove, size).toBeGreaterThan(24);
      expect.soft(scroll, size).toBe(0);
    });
  });

  test(`${hash} follows the header on a small or short screen, without scrolling`, async ({ page }) => {
    await open(page, hash, title);
    await atEachSize(page, [[390, 844], [1280, 600], [320, 568]], async (size) => {
      const { spaceAbove, spaceBelow, scroll } = await centerGap(page);
      expect.soft(spaceAbove, size).toBeLessThanOrEqual(80);
      expect.soft(spaceBelow, size).toBeGreaterThanOrEqual(0);
      expect.soft(scroll, size).toBe(0);
    });
  });
}

test.describe('no favorites yet', () => {
  const openFavorites = async (page: Page) => {
    await page.goto('./#/dictionary');
    await expect(page.locator('h1')).toHaveText(t.dictionary.title);
    await writeTables(page, { words: [wordRecord('apfel', 'Apfel', 'der', 'elma')] });
    await page.reload();
    await page.locator('.segmented label').filter({ hasText: t.dictionary.filterFavorites }).click();
    await expect(page.getByText(t.dictionary.noFavorites)).toBeVisible();
    await settled(page);
  };

  test('shows the fox and a line of explanation, and no buttons', async ({ page }) => {
    await openFavorites(page);
    await expect(page.locator('.empty-fox')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('.empty-fox-heart')).toHaveCount(1);
    await expect(page.getByText(t.dictionary.noFavoritesSupport)).toBeVisible();
    await expect(page.locator('.empty .btn')).toHaveCount(0);
  });

  test('a search with no results has the fox with its magnifying glass, and the answer in view above a phone keyboard', async ({ page }) => {
    await openFavorites(page);
    await page.getByLabel(t.dictionary.searchLabel).fill('yokbuyle');
    await expect(page.locator('.empty-fox')).toHaveAttribute('data-scene', 'search');
    await expect(page.locator('.empty-fox')).toHaveAttribute('aria-hidden', 'true');
    await page.setViewportSize({ width: 390, height: 844 });
    const answer = (await page.getByText(t.dictionary.noResults('yokbuyle'), { exact: true }).boundingBox())!;
    expect(answer.y + answer.height).toBeLessThan(844 - 336);
  });

  test('going back to all words brings the list back', async ({ page }) => {
    await openFavorites(page);
    await page.locator('.segmented label').filter({ hasText: t.dictionary.filterAll }).click();
    await expect(page.getByRole('link', { name: /Apfel/ })).toBeVisible();
    await expect(page.locator('.empty-fox')).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`has no accessibility problems in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openFavorites(page);
      expect(await accessibilityProblems(page, { within: 'main' })).toEqual([]);
    });
  }

  test('rests in the middle of the space below the filter on a large screen', async ({ page }) => {
    await openFavorites(page);
    await atEachSize(page, [[1440, 900], [2560, 1300]], async (size) => {
      const { above, below } = await page.evaluate(() => {
        const items = [...document.querySelector('.empty')!.children].map((el) => el.getBoundingClientRect());
        const main = document.querySelector('main')!;
        return {
          above: Math.min(...items.map((box) => box.top)) - document.querySelector('.filter-row')!.getBoundingClientRect().bottom,
          below: main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom) - Math.max(...items.map((box) => box.bottom)),
        };
      });
      expect.soft(Math.abs(above - below), size).toBeLessThanOrEqual(26);
      expect.soft(await downScroll(page), size).toBe(0);
    });
  });

  test('fits every size, with the same size of picture as the others', async ({ page }) => {
    const SIZES: Size[] = [[320, 568], [390, 844], [1280, 600]];
    const pictures: Record<string, number> = {};
    await openFavorites(page);
    await atEachSize(page, SIZES, async (size) => {
      pictures[size] = (await page.locator('.empty-fox').boundingBox())!.width;
      expect.soft(await sidewaysScroll(page), size).toBeLessThanOrEqual(0);
      await expect.soft(page.getByText(t.dictionary.noFavoritesSupport), size).toBeInViewport({ ratio: 1 });
    });
    await open(page, '#/collections', t.collections.emptyTitle);
    await atEachSize(page, SIZES, async (size) => expect.soft(Math.abs((await page.locator('.empty-fox').boundingBox())!.width - pictures[size]!), size).toBeLessThanOrEqual(1));
  });
});

test.describe('studying with nothing to study', () => {
  for (const hash of ['#/practice', '#/review']) {
    test(`${hash} without words shows the fox and the way to add some at every size`, async ({ page }) => {
      await page.goto(`./${hash}`);
      await expect(page.getByText(t.practice.emptyTitle)).toBeVisible();
      await expect(page.locator('.empty-fox')).toHaveAttribute('data-scene', 'practice');
      await atEachSize(page, [[320, 568], [390, 844], [1280, 800]], async (size) => {
        await expect.soft(page.getByRole('main').getByRole('link', { name: t.nav.import }), size).toBeInViewport({ ratio: 1 });
        expect.soft([await sidewaysScroll(page), await downScroll(page)], size).toEqual([0, 0]);
      });
    });
  }
});

test('the drawing grows as one piece with larger text, letters included', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await open(page, '#/dictionary', t.dictionary.emptyTitle);
  const share = () => page.evaluate(() => document.querySelector('.empty-fox-letter')!.getBoundingClientRect().height / document.querySelector('.empty-fox')!.getBoundingClientRect().height);
  const usual = await share();
  await setTextSize(page, 32);
  expect(await share()).toBeCloseTo(usual, 1);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test('a slow start shows the fox over the loading text, only once the wait is noticeable', async ({ page }) => {
  // The dictionary never answers, so Smart Review keeps loading.
  await page.route('**/dictionary/**', () => undefined);
  await page.goto('./#/review');
  const loading = page.locator('.screen > .loading');
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute('role', 'status');
  expect(await loading.evaluate((item) => getComputedStyle(item).animationDelay)).toBe('0.4s');
  await atEachSize(page, [[320, 568], [1280, 800]], async (size) => {
    const fox = (await loading.locator('.loading-fox').boundingBox())!;
    const text = (await page.getByText(t.common.loading, { exact: true }).boundingBox())!;
    expect.soft(text.y, size).toBeGreaterThanOrEqual(fox.y + fox.height);
    expect.soft(Math.abs(fox.x + fox.width / 2 - (text.x + text.width / 2)), size).toBeLessThanOrEqual(1);
  });
});
