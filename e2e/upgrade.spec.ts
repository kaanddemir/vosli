import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readLibrary, wordRecord, writeTables } from './library';
import { t } from '../src/i18n/strings';

const DIST = join(process.cwd(), 'dist', 'app');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };

/** Serves the production build. Changing `release` changes the service worker's bytes, as a new deployment does. */
function serveBuild() {
  const state = { release: '', server: null as Server | null, url: '' };
  state.server = createServer((request, response) => {
    void (async () => {
      const path = normalize(new URL(request.url ?? '/', 'http://x').pathname);
      const file = join(DIST, path === '/' ? 'index.html' : path);
      try {
        let body: Buffer | string = await readFile(file);
        if (path === '/sw.js') body = `${body.toString()}\n// ${state.release}`;
        response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        response.end(body);
      } catch {
        response.writeHead(404).end();
      }
    })();
  });
  return new Promise<typeof state>((resolve) => {
    state.server!.listen(0, '127.0.0.1', () => {
      const address = state.server!.address();
      state.url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/`;
      resolve(state);
    });
  });
}

const LEARNING_DATA = {
  words: [wordRecord('apfel', 'Apfel', 'der', 'elma', { createdAt: 1000, updatedAt: 1000 })],
  cards: [{ wordId: 'apfel', track: 'to_meaning', schedulerVersion: 'vosli-v1/FSRS-6/ts-fsrs@6.0.0', fsrs: { stability: 3, difficulty: 5, dueAt: 9_999_999_999_999, lastReviewAt: 1000, lastReviewDay: 0, state: 2, learningStep: 0 } }],
  reviewLogs: [{ mode: 'practice', wordId: 'apfel', track: 'to_meaning', at: 1000, result: 'correct' }],
  collections: [{ id: 'mine', kind: 'custom', name: 'Zor', position: 0, sourceId: null, createdAt: 1000 }],
  collectionMembers: [{ collectionId: 'mine', wordId: 'apfel', addedAt: 1000 }],
};

const store = (page: Page) =>
  writeTables(page, LEARNING_DATA);

const everyTable = (page: Page) =>
  readLibrary(page);

test('a new version waits for the learner, then keeps every record and stays offline-ready', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright WebKit cannot run service workers offline here; covered on Chromium');
  const site = await serveBuild();
  try {
    site.release = 'first';
    await page.goto(site.url);
    await expect(page.locator('h1')).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await store(page);
    await page.evaluate(() => localStorage.setItem('vosli.theme', 'dark'));
    const before = await everyTable(page);
    expect(before.words).toHaveLength(1);

    site.release = 'second';
    const firstWorker = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
      return registration.active?.scriptURL;
    });
    expect(firstWorker).toBeTruthy();

    // Nothing changes until the learner agrees.
    const prompt = page.getByRole('button', { name: t.update.apply });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    expect(await everyTable(page)).toEqual(before);

    await Promise.all([page.waitForEvent('load'), prompt.click()]);
    await expect(page.locator('h1')).toBeVisible();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await expect(prompt).toBeHidden();

    expect(await everyTable(page)).toEqual(before);
    expect(await page.evaluate(() => localStorage.getItem('vosli.theme'))).toBe('dark');
    const cached = await page.evaluate(async () => Boolean(await caches.match('dictionary/de/lemmas.txt', { ignoreSearch: true })) || (await Promise.all((await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).some((entry) => entry.url.includes('dictionary/de/lemmas.txt'))))).some(Boolean));
    expect(cached).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await page.goto(`${site.url}#/dictionary`);
    await expect(page.getByText('Apfel')).toBeVisible();
    await context.setOffline(false);
  } finally {
    site.server?.close();
  }
});
