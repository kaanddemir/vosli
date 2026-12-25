import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { expect, test } from './fixtures';

/** Sources & Licenses: one page of credits for the whole app, reached from the end of Settings. */

const prepare = async (page: Page, locale: string, learning: string, hash = '#/settings/sources') => {
  await page.goto('./#/');
  await expect(page.locator('h1')).toBeVisible();
  await page.evaluate(
    ([chosen, language]) =>
      new Promise<void>((resolve) => {
        localStorage.setItem('vosli.locale', chosen!);
        const request = indexedDB.open('vosli');
        request.onsuccess = () => {
          const tx = request.result.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ key: 'learningLanguage', value: language });
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
    [locale, learning],
  );
  await page.goto(`./${hash}`);
  await page.reload();
  await expect(page.locator('h1')).toBeVisible();
};

const NOTICES = ['Copyright (c) 2026 Kaan Demir', 'Vosli German Dictionary Data', 'Copyright 2000-2026 by Kevin Atkinson', 'Vosli German Pronunciation Credits', 'Vosli English Pronunciation Credits', 'Vosli English Pronunciation Credits', 'The Mozilla Foundation and Telefonica S.A.', 'CoreJS Company'];

/** Presses every license text and reads what opens: the document itself, never the app. */
async function openEachNotice(page: Page) {
  const links = page.locator('.source a[href^="./"]');
  await expect(links).toHaveCount(NOTICES.length);
  for (const [at, text] of NOTICES.entries()) {
    const [opened] = await Promise.all([page.context().waitForEvent('page'), links.nth(at).click()]);
    await expect(opened.locator('body')).toContainText(text, { timeout: 15_000 });
    await expect(opened.locator('#app')).toHaveCount(0);
    await opened.close();
  }
}

/** The build under /Vosli/, with a plain 404 for anything that is not there. */
async function serveInSubfolder() {
  const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml' };
  const server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    const file = join('dist', path.replace(/^\/Vosli\//, '') || 'index.html');
    if (!path.startsWith('/Vosli/') || !existsSync(file)) return void response.writeHead(404).end('Not found');
    response.writeHead(200, { 'Content-Type': types[file.split('.').pop()!] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/Vosli/`, stop: () => void server.close() };
}

const CC = 'https://creativecommons.org/licenses/by-sa/4.0/';

for (const [locale, strings] of [['en', en], ['tr', tr], ['de', de]] as const) {
  for (const learning of ['de', 'en', 'other'] as const) {
    test(`every credit is there in a ${learning} workspace, in ${locale}`, async ({ page }) => {
      await prepare(page, locale, learning);
      const s = strings.sources;
      await expect(page.locator('h1')).toHaveText(strings.settings.sources);
      await expect(page.locator('.list-label')).toHaveText([s.code, s.dictionaries, s.essentials, s.pronunciation, s.font, s.libraries]);
      const sources = page.locator('.source');
      await expect(sources.locator('.source-name')).toHaveText([strings.appName, s.wiktionary, 'English Speller Database (ESDB)', 'CEFR-J Wordlist Version 1.6', 'TUFS Basic Vocabulary', 'google-books-ngram-frequency', 'Wikimedia Commons', s.wiktionary, s.wiktionaryEnglish, 'Fira Sans', s.libraryNames]);
      const links = await sources.evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('a')].map((link) => link.getAttribute('href'))));
      expect(links).toEqual([
        ['./LICENSE.txt'],
        ['https://de.wiktionary.org/', CC, './dictionary/de/LICENSE.txt'],
        ['https://github.com/en-wl/wordlist', './dictionary/en/LICENSE.txt'],
        ['https://www.cefr-j.org/download.html'],
        ['https://malindo.aa-ken.jp/TUFSOpenLgResources.html', 'https://creativecommons.org/licenses/by/4.0/'],
        ['https://github.com/orgtre/google-books-ngram-frequency', 'https://creativecommons.org/licenses/by/3.0/'],
        ['https://commons.wikimedia.org/'],
        ['https://de.wiktionary.org/', CC, './pronunciation/de/LICENSE.txt', './pronunciation/en/LICENSE.txt'],
        ['https://en.wiktionary.org/', CC, './pronunciation/en/LICENSE.txt'],
        ['https://github.com/mozilla/Fira', './third-party-licenses.txt'],
        ['./third-party-licenses.txt'],
      ]);
      // One shape: name, license and author, use, legal links, citation, in that order, with nothing empty.
      const shapes = await sources.evaluateAll((rows) => rows.map((row) => [...row.children].map((part) => part.className)));
      const order = ['source-name', 'source-meta', 'source-use', 'source-legal', 'source-citation'];
      for (const shape of shapes) expect(shape).toEqual(order.filter((part) => shape.includes(part)));
      for (const shape of shapes) expect(shape.slice(0, 2)).toEqual(order.slice(0, 2));
      expect(await sources.locator('h3, p').evaluateAll((parts) => parts.filter((part) => !part.textContent!.trim()).length)).toBe(0);
      // Standard licenses by their official names; sources with their own terms show who made them and the full text.
      const legal = strings.sources;
      await expect(sources.locator('.source-meta')).toHaveText([
        'MIT · Copyright (c) 2026 Kaan Demir',
        `CC BY-SA 4.0 · ${legal.wiktionaryBy}`,
        'Copyright 2000-2026 by Kevin Atkinson',
        'Yukio Tono, Tokyo University of Foreign Studies',
        'CC BY 4.0 · Tokyo University of Foreign Studies',
        'CC BY 3.0 · orgtre, Google Books Ngram Corpus',
        'CC BY-SA, CC BY, CC0, GFDL, FAL',
        `CC BY-SA 4.0 · ${legal.wiktionaryBy}`,
        `CC BY-SA 4.0 · ${legal.wiktionaryBy}`,
        'SIL Open Font License 1.1 · The Mozilla Foundation and Telefonica S.A.',
        'MIT, Apache 2.0, BSD',
      ]);
      // The last line of an entry holds every license text and citation it has, and nothing else.
      expect(await sources.evaluateAll((rows) => rows.map((row) => [...(row.querySelector('.source-legal')?.children ?? [])].map((link) => link.textContent)))).toEqual([
        [legal.notice],
        [legal.notice],
        [legal.notice],
        [legal.citation],
        [legal.citation],
        [],
        [],
        [legal.noticeFor(strings.lang.de.name), legal.noticeFor(strings.lang.en.name)],
        [legal.notice],
        [legal.notice],
        [legal.notices],
      ]);
      await expect(page.getByTestId('pronunciation-privacy')).toHaveText(s.recordingsUse);
    });
  }
}

test('is the last row of Settings, goes back there, and adds nothing to the menu', async ({ page }) => {
  await prepare(page, 'en', 'de', '#/settings');
  await expect(page.locator('.source')).toHaveCount(0);
  const last = page.getByRole('main').locator('.list-item').last().getByRole('link');
  await expect(last).toHaveText('Sources & Licenses');
  await expect(page.locator('.list-label').last()).toHaveText(en.settings.about);
  const nav = page.getByRole('navigation', { name: en.mainNav });
  const menu = await nav.getByRole('link').count();
  await last.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/settings\/sources$/);
  await expect(page.locator('#main')).toBeFocused();
  await expect(nav.getByRole('link')).toHaveCount(menu);
  await expect(nav.getByRole('link', { name: en.nav.settings })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('main').getByRole('link', { name: en.settings.title }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.locator('h1')).toHaveText(en.settings.title);
  await page.goBack();
  await expect(page.locator('h1')).toHaveText(en.settings.sources);
});

test('the page and its license notices open offline', async ({ page, context }) => {
  await prepare(page, 'en', 'other');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.source')).toHaveCount(11);
  await openEachNotice(page);
});

for (const [where, start] of [
  ['the production build', async () => ({ url: './', stop: () => undefined })],
  // The dev server makes both build-time notices itself; before, it answered their links with the app.
  ['the dev server', async () => ({ url: 'http://127.0.0.1:4174/', stop: () => undefined })],
  ['a subfolder, as on GitHub Pages', serveInSubfolder],
] as const) {
  test(`every license text opens when pressed, in ${where}`, async ({ page }) => {
    const { url, stop } = await start();
    await page.goto(`${url}#/settings/sources`);
    await openEachNotice(page);
    stop();
  });
}

test('every link to a source opens its own page beside the app when pressed', async ({ page, context }) => {
  // Answered here, so the test never depends on other people's servers.
  await context.route(/^https:/, (route) => route.fulfill({ contentType: 'text/plain', body: route.request().url() }));
  await page.goto('./#/settings/sources');
  const links = page.locator('.source a[href^="https:"]');
  await expect(links).toHaveCount(14);
  for (const link of await links.all()) {
    const href = (await link.getAttribute('href'))!;
    const [opened] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await expect(opened.locator('body')).toHaveText(href);
    await opened.close();
    await expect(page).toHaveURL(/#\/settings\/sources$/);
  }
});

test('the complete citations unfold in place, by keyboard, word for word', async ({ page }) => {
  await prepare(page, 'tr', 'other');
  const buttons = page.getByRole('button', { name: tr.sources.citation });
  const citations = page.locator('.source-citation');
  await expect(buttons).toHaveCount(2);
  await expect(citations.first()).toBeHidden();
  await buttons.first().focus();
  await page.keyboard.press('Enter');
  await expect(buttons.first()).toHaveAttribute('aria-expanded', 'true');
  // The wording the CEFR-J Wordlist asks for, in English whatever the interface speaks.
  await expect(citations.first()).toBeVisible();
  await expect(citations.first()).toHaveText('The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from https://www.cefr-j.org/download.html on 24/12/2026.');
  await expect(citations.first()).toHaveAttribute('lang', 'en');
  await buttons.nth(1).click();
  await expect(citations.nth(1).locator('p')).toHaveText([/^Kawaguchi, Yuji\. 2007\./, /^Francis Bond, Hiroki Nomoto/]);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const locale of ['tr', 'de'] as const) {
    test(`fits at 320px with 200% text and has no accessibility problems, ${locale}, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.emulateMedia({ colorScheme: scheme });
      await prepare(page, locale, 'en');
      for (const more of await page.locator('.source-legal button').all()) await more.click();
      for (const size of ['16px', '32px']) {
        await page.evaluate((value) => (document.documentElement.style.fontSize = value), size);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), size).toBeLessThanOrEqual(0);
        for (const box of await page.locator('.source a').evaluateAll((links) => links.flatMap((link) => [...link.getClientRects()].map((rect) => rect.right)))) expect(box).toBeLessThanOrEqual(320);
      }
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => v.id)).toEqual([]);
    });
  }
}
