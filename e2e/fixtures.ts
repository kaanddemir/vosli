import { expect, test as base } from '@playwright/test';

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
