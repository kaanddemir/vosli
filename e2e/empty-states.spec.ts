import AxeBuilder from '@axe-core/playwright';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { t } from '../src/i18n/strings';

const SCREENS = [
  { hash: '#/dictionary', title: t.dictionary.emptyTitle, support: t.dictionary.emptySupport, primary: t.dictionary.addWord },
  { hash: '#/collections', title: t.collections.emptyTitle, support: t.collections.emptySupport, primary: t.collections.create },
];

/** German and English offer A1 Essentials in Collections, so its empty state is met in the Other workspace, which has no starter set. */
const learnOther = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('vosli');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ key: 'learningLanguage', value: 'other' });
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
  );

const open = async (page: Page, hash: string, title: string) => {
  await page.goto(`./${hash}`);
  if (hash === '#/collections') {
    await expect(page.locator('h1')).toBeVisible();
    await learnOther(page);
  }
  await page.reload();
  await expect(page.getByText(title)).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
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
      expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
    });
  }

  for (const [width, height] of [[320, 568], [390, 844], [667, 375]] as const) {
    test(`${hash} fits at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, hash, title);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const art = (await page.locator('.empty-fox').boundingBox())!;
      expect(art.width).toBeLessThanOrEqual(220);
      const text = (await page.getByText(title).boundingBox())!;
      expect(text.y).toBeGreaterThanOrEqual(art.y + art.height - 12);
    });
  }
}

test('the letters in the book belong to the learning language, whatever the interface language', async ({ page }) => {
  const letters = () => page.locator('.empty-fox-letter').allTextContents();
  await open(page, '#/dictionary', t.dictionary.emptyTitle);
  expect(await letters()).toEqual(['ä', 'ß']);
  // An English workspace with a German interface: the letters follow what is learned.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        localStorage.setItem('vosli.locale', 'de');
        const request = indexedDB.open('vosli');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ key: 'learningLanguage', value: 'en' });
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('.empty-fox')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(letters).toEqual(['A', 'Z']);
  const [left, right] = await page.locator('.empty-fox-letter').evaluateAll((items) => items.map((item) => [item.getAttribute('x'), item.getAttribute('y'), item.getAttribute('transform')]));
  // One on each page, the same distance from the fold.
  expect(left).toEqual(['74', '116', null]);
  expect(right).toEqual(['146', '116', null]);
});

test('a page that does not exist stays plain: the fox is for empty places, not for errors', async ({ page }) => {
  await page.goto('./#/collections/none');
  await expect(page.getByText(t.collections.notFound).first()).toBeVisible();
  await expect(page.locator('.empty-fox')).toHaveCount(0);
});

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
  for (const [width, height] of [[1440, 900], [1100, 700], [2560, 1300]] as const) {
    test(`${hash} rests in the middle of the space below the header at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, hash, title);
      const { spaceAbove, spaceBelow, scroll } = await centerGap(page);
      // The gap between the header and the content adds to the space above.
      expect(Math.abs(spaceAbove - spaceBelow)).toBeLessThanOrEqual(26);
      expect(spaceAbove).toBeGreaterThan(24);
      expect(scroll).toBe(0);
    });
  }

  for (const [width, height] of [[390, 844], [1280, 600], [320, 568]] as const) {
    test(`${hash} follows the header at ${width}x${height}, without scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, hash, title);
      const { spaceAbove, spaceBelow, scroll } = await centerGap(page);
      expect(spaceAbove).toBeLessThanOrEqual(80);
      expect(spaceBelow).toBeGreaterThanOrEqual(0);
      expect(scroll).toBe(0);
    });
  }
}

test.describe('no favorites yet', () => {
  const openFavorites = async (page: Page) => {
    await page.goto('./#/dictionary');
    await expect(page.locator('h1')).toHaveText(t.dictionary.title);
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('vosli');
          open.onsuccess = () => {
            const tx = open.result.transaction('words', 'readwrite');
            tx.objectStore('words').put({ id: 'apfel', language: 'de', identityKey: 'Apfel|der', lemma: 'Apfel', article: 'der', pos: 'noun', plural: null, meanings: [{ text: 'elma', note: null }], senseTag: null, searchTokens: [], favoritedAt: null, createdAt: 1, updatedAt: 1, deletedAt: null });
            tx.oncomplete = () => {
              open.result.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await page.reload();
    await page.locator('.segmented label').filter({ hasText: t.dictionary.filterFavorites }).click();
    await expect(page.getByText(t.dictionary.noFavorites)).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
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
      expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
    });
  }

  for (const [width, height] of [[1440, 900], [2560, 1300]] as const) {
    test(`rests in the middle of the space below the filter at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openFavorites(page);
      const { above, below, scroll } = await page.evaluate(() => {
        const items = [...document.querySelector('.empty')!.children].map((el) => el.getBoundingClientRect());
        const main = document.querySelector('main')!;
        return {
          above: Math.min(...items.map((box) => box.top)) - document.querySelector('.filter-row')!.getBoundingClientRect().bottom,
          below: main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom) - Math.max(...items.map((box) => box.bottom)),
          scroll: document.documentElement.scrollHeight - innerHeight,
        };
      });
      expect(Math.abs(above - below)).toBeLessThanOrEqual(26);
      expect(scroll).toBe(0);
    });
  }

  for (const [width, height] of [[320, 568], [390, 844], [1280, 600]] as const) {
    test(`fits at ${width}x${height} with the same size of picture as the others`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openFavorites(page);
      const size = (await page.locator('.empty-fox').boundingBox())!.width;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await expect(page.getByText(t.dictionary.noFavoritesSupport)).toBeInViewport({ ratio: 1 });
      await open(page, '#/collections', t.collections.emptyTitle);
      expect(Math.abs((await page.locator('.empty-fox').boundingBox())!.width - size)).toBeLessThanOrEqual(1);
    });
  }
});

test.describe('studying with nothing to study', () => {
  for (const hash of ['#/practice', '#/review']) {
    for (const [width, height] of [[320, 568], [390, 844], [1280, 800]] as const) {
      test(`${hash} without words shows the fox and the way to add some at ${width}x${height}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto(`./${hash}`);
        await expect(page.getByText(t.practice.emptyTitle)).toBeVisible();
        await expect(page.locator('.empty-fox')).toHaveAttribute('data-scene', 'practice');
        await expect(page.getByRole('main').getByRole('link', { name: t.nav.import })).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0]);
      });
    }
  }
});

test('the drawing grows as one piece with larger text, letters included', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await open(page, '#/dictionary', t.dictionary.emptyTitle);
  const share = () => page.evaluate(() => document.querySelector('.empty-fox-letter')!.getBoundingClientRect().height / document.querySelector('.empty-fox')!.getBoundingClientRect().height);
  const usual = await share();
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  expect(await share()).toBeCloseTo(usual, 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test.describe('a slow start', () => {
  for (const [width, height] of [[320, 568], [1280, 800]] as const) {
    test(`shows the fox over the loading text at ${width}x${height}, only once the wait is noticeable`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      // The dictionary never answers, so Smart Review keeps loading.
      await page.route('**/dictionary/**', () => undefined);
      await page.goto('./#/review');
      const loading = page.locator('.screen > .loading');
      await expect(loading).toBeVisible();
      await expect(loading).toHaveAttribute('role', 'status');
      const fox = (await loading.locator('.loading-fox').boundingBox())!;
      const text = (await page.getByText(t.common.loading, { exact: true }).boundingBox())!;
      expect(text.y).toBeGreaterThanOrEqual(fox.y + fox.height);
      expect(Math.abs(fox.x + fox.width / 2 - (text.x + text.width / 2))).toBeLessThanOrEqual(1);
      expect(await loading.evaluate((item) => getComputedStyle(item).animationDelay)).toBe('0.4s');
    });
  }
});
