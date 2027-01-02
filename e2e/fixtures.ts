import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { setLearningLanguage } from './library';
import { DB_NAME, MIGRATIONS, SCHEMA_VERSION } from '../src/data/schema';

/** One key or index as Dexie writes it (`&id`, `[a+b]`) in the terms of IndexedDB. */
const keyOf = (text: string) => {
  const name = text.replace(/^&/, '');
  return { name, path: name.startsWith('[') ? name.slice(1, -1).split('+') : name, unique: text.startsWith('&') };
};
const TABLES = Object.entries(Object.assign({}, ...MIGRATIONS.map((migration) => migration.stores)) as Record<string, string>).map(([name, schema]) => {
  const [key, ...indexes] = schema.split(', ').map(keyOf);
  return { name, key: { keyPath: key!.path }, indexes };
});
const SETTLED = [
  { key: 'learningLanguage', value: 'de' },
  { key: 'onboarding', value: { via: 'welcome', at: 1 } },
];

/** What `existingLearner` does, for a context a test opens itself. */
export const settleInGerman = (context: BrowserContext): Promise<unknown> =>
  context.addInitScript(
    ({ name, version, tables, meta }) => {
      try {
        const request = indexedDB.open(name, version);
        request.onupgradeneeded = () => {
          for (const table of tables) {
            const store = request.result.createObjectStore(table.name, table.key);
            for (const index of table.indexes) store.createIndex(index.name, index.path, { unique: index.unique });
          }
          for (const row of meta) request.transaction!.objectStore('meta').put(row);
        };
        request.onsuccess = () => request.result.close();
      } catch {
        // No IndexedDB here: the app shows its own message, as it would for anyone.
      }
    },
    { name: DB_NAME, version: SCHEMA_VERSION * 10, tables: TABLES, meta: SETTLED },
  );

/**
 * Every spec runs as a learner who has settled in German, unless it asks otherwise: the welcome is a first-start
 * question, and these specs are about everything after it. The database is made before the app loads, with the
 * app's own tables and only those two choices in it, so the interface language stays unsaved. A database that
 * already exists is only opened and closed again.
 *
 * Specs about the first start set existingLearner to false and meet the welcome as a new learner does.
 */
export const test = base.extend<{ existingLearner: boolean }>({
  existingLearner: [true, { option: true }],
  context: async ({ context, browserName, existingLearner }, use) => {
    if (existingLearner) {
      await settleInGerman(context);
    }
    // Published pages carry a security policy (scripts/csp.mjs). Nothing the app or website does may ever run into it.
    // WebKit reports a style of its own inside every <select>, which looks and works the same without it. Chromium still
    // finds any inline style of Vosli's.
    const ownStyle = (text: string) => browserName === 'webkit' && text.startsWith('Refused to apply a stylesheet because its hash');
    const refused: string[] = [];
    context.on('console', (message) => /content security policy/iu.test(message.text()) && !ownStyle(message.text()) && refused.push(message.text()));
    await use(context);
    expect(refused).toEqual([]);
  },
});

export { expect };

/**
 * For the first thing on a screen that needs a dictionary, which is several megabytes. The app waits up to 15 seconds
 * for the file (TIMEOUT_MS in src/dictionary/loadDictionary.ts) and shows nothing false meanwhile, so a busy test
 * server is not a failure before then. Only the wait is longer: what is expected stays as exact.
 */
export const DICTIONARY_LOAD = { timeout: 15_000 };

/**
 * Every error the page throws from now on, added to a list. Left out is one message that is no error of the app: Safari reports a
 * dictionary request that a reload cut off, and the app asks for the file again on the page that follows.
 */
export function pageErrors(page: Page, errors: string[] = []): string[] {
  page.on('pageerror', (error) => {
    if (!/\/dictionary\/[a-z]+\/[a-z]+\.txt due to access control checks\.$/.test(error.message)) errors.push(error.message);
  });
  return errors;
}

/**
 * For the screen that follows adding an Essentials set. Hundreds of words are written in one transaction: about a second
 * in Safari, but several when other tests keep the disk busy.
 */
export const SET_ADDED = { timeout: 15_000 };

/** Opens the app once, makes English the saved learning language, and leaves the page to be navigated again. */
export const learnEnglish = async (page: import('@playwright/test').Page) => {
  await page.goto('./');
  await page.locator('main').waitFor();
  await setLearningLanguage(page, 'en');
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
