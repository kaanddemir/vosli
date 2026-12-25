import { expect, test as base, type Page } from '@playwright/test';

/**
 * Every spec runs as a learner who used Vosli before learning languages, in German, unless it asks otherwise: the
 * welcome is a first-start question, and these specs are about everything after it. The database is opened once,
 * empty, before the app loads, exactly as an older release would have left one. The app's own upgrade then finds an
 * existing database and records it as German and settled, through the same migration real learners go through, and
 * the interface language stays unsaved. A database that already exists is only opened and closed again.
 *
 * Specs about the first start set existingLearner to false and meet the welcome as a new learner does.
 */
export const test = base.extend<{ existingLearner: boolean }>({
  existingLearner: [true, { option: true }],
  context: async ({ context, existingLearner }, use) => {
    if (existingLearner) {
      await context.addInitScript(() => {
        try {
          const request = indexedDB.open('vosli');
          request.onsuccess = () => request.result.close();
        } catch {
          // No IndexedDB here: the app shows its own message, as it would for anyone.
        }
      });
    }
    await use(context);
  },
});

export { expect };

/**
 * For the first thing on a screen that needs a dictionary, which is several megabytes. The app waits up to 15 seconds
 * for the file (TIMEOUT_MS in src/dictionary/loadDictionary.ts) and shows nothing false meanwhile, so a busy test
 * server is not a failure before then. Only the wait is longer: what is expected stays as exact.
 */
export const DICTIONARY_LOAD = { timeout: 15_000 };

/** Opens the app once, makes English the saved learning language, and leaves the page to be navigated again. */
export const learnEnglish = async (page: import('@playwright/test').Page) => {
  await page.goto('./');
  await page.locator('main').waitFor();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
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
};

/** Opens a long word list to its end: it shows a hundred words at a time. */
export async function showAll(page: Page, more: string): Promise<void> {
  const button = page.getByRole('main').getByRole('button', { name: more, exact: true });
  await expect(page.locator('h1')).toBeVisible();
  while (await button.count()) await button.click();
}

/** Reads through the new words Smart Review shows before asking them, up to the first question or whatever else is there. */
export async function meetNewWords(page: Page): Promise<void> {
  const shown = page.getByTestId('intro-meaning');
  await page.locator('[data-testid="practice-question"], [data-testid="practice-summary"], [data-testid="review-ready"], .empty').first().waitFor();
  while (await shown.count()) {
    const word = await page.getByTestId('practice-question').innerText();
    await expect(async () => {
      if ((await shown.count()) && (await page.getByTestId('practice-question').innerText()) === word) await page.getByTestId('practice-action').click({ timeout: 1000 });
      expect((await shown.count()) === 0 || (await page.getByTestId('practice-question').innerText()) !== word).toBe(true);
    }).toPass({ intervals: [120], timeout: 5000 });
  }
}
