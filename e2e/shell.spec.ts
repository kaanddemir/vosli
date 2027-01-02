import { readFileSync } from 'node:fs';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readTable, wordRecord, writeTables } from './library';
import { accessibilityProblems, atEachSize, setTextSize, settled, sidewaysScroll } from './layout';
import { DB_NAME } from '../src/data/schema';
import { t } from '../src/i18n/strings';
import { uuid } from '../tests/support/ids';

const SCREENS = [
  { hash: '#/', heading: t.home.title, nav: t.nav.home },
  { hash: '#/dictionary', heading: t.dictionary.title, nav: t.nav.dictionary },
  { hash: '#/collections', heading: t.collections.title, nav: t.nav.collections },
  { hash: '#/practice', heading: t.practice.title, nav: null },
  { hash: '#/import', heading: t.import.title, nav: null },
  { hash: '#/settings', heading: t.settings.title, nav: null },
  { hash: '#/settings/sources', heading: t.settings.sources, nav: null },
];

async function open(page: Page, hash = '#/') {
  await page.goto(`./${hash}`);
  await expect(page.locator('h1')).toBeVisible();
  // The screen fades in; contrast is only meaningful once it has settled.
  await settled(page);
}

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe('navigation', () => {
  test('reaches every main screen from the menu', { tag: '@smoke' }, async ({ page }) => {
    await open(page);
    const nav = page.getByRole('navigation', { name: t.mainNav });
    for (const screen of SCREENS) {
      if (!screen.nav) continue;
      await nav.getByRole('link', { name: screen.nav }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(screen.heading);
      await expect(nav.getByRole('link', { name: screen.nav })).toHaveAttribute('aria-current', 'page');
      // The default language's title, the same as index.html, which search results show; screens never change it.
      await expect(page).toHaveTitle(t.documentTitle);
    }
  });

  test('reaches Settings from the menu on wide screens and from Today on phones', async ({ page }) => {
    await open(page);
    await page.getByRole('link', { name: t.nav.settings }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.settings.title);
  });

  test('reaches Import from Today and from Collections', async ({ page }) => {
    await open(page);
    await page.getByRole('main').getByRole('link', { name: t.nav.import }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.import.title);
    await page.getByRole('link', { name: t.nav.collections }).first().click();
    await page.getByRole('main').getByRole('link', { name: t.nav.import }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.import.title);
  });

  test('Practice is unavailable without words and opens once words exist', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('button', { name: t.home.freePractice })).toBeDisabled();
    await putWord(page, 'a', 'Fuß');
    await page.reload();
    await page.getByRole('link', { name: t.home.freePractice }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.practice.title);
  });

  test('Practice has no menu and closes back to Today', async ({ page }) => {
    await open(page, '#/practice');
    await expect(page.getByRole('navigation', { name: t.mainNav })).toHaveCount(0);
    await page.getByRole('link', { name: t.common.close }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.home.title);
    await expect(page.getByRole('navigation', { name: t.mainNav })).toBeVisible();
  });

  test('sends an unknown address home', async ({ page }) => {
    await open(page, '#/not-a-page');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.home.title);
  });

  test('moves focus to the new screen', async ({ page }) => {
    await open(page);
    await page.getByRole('navigation', { name: t.mainNav }).getByRole('link', { name: t.nav.dictionary }).click();
    await expect(page.locator('main')).toBeFocused();
  });
});

test.describe('keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop keyboard only');

  test('skip link is first and moves to the content', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari skips links on Tab by default; the next test covers WebKit');
    await open(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: t.skipToContent })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
  });

  test('menu links can be focused and opened with Enter', async ({ page }) => {
    await open(page);
    const link = page.getByRole('navigation', { name: t.mainNav }).getByRole('link', { name: t.nav.collections });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.collections.title);
  });

  test('tab order visits all menu links', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari skips links on Tab by default');
    await open(page);
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      seen.push(await page.evaluate(() => document.activeElement?.textContent?.trim() || ''));
    }
    for (const label of [t.nav.home, t.nav.dictionary, t.nav.collections, t.nav.settings]) expect(seen).toContain(label);
  });

  test('Escape leaves Practice', async ({ page }) => {
    await open(page, '#/practice');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.home.title);
  });

  test('theme radios work with arrow keys', async ({ page, browserName }) => {
    await open(page, '#/settings');
    await page.getByRole('radio', { name: t.settings.themes.system }).focus();
    await page.keyboard.press('ArrowRight');
    if (browserName !== 'webkit') await expect(page.getByRole('radio', { name: t.settings.themes.light, exact: true })).toBeChecked();
    await page.getByRole('radio', { name: t.settings.themes.dark }).focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('radio', { name: t.settings.themes.dark })).toBeChecked();
    expect(await theme(page)).toBe('dark');
  });

  test('focus indicator is visible on menu links', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari skips links on Tab by default');
    await open(page);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('navigation', { name: t.mainNav }).getByRole('button', { name: t.collapseMenu })).toBeFocused();
    expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe('solid');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('navigation', { name: t.mainNav }).getByRole('link', { name: t.nav.home })).toBeFocused();
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
    expect(outline).toBe('solid');
  });
});

test.describe('themes', () => {
  test('System follows the operating system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    expect(await theme(page)).toBe('dark');
    expect(await background(page)).toBe('rgb(25, 25, 25)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => theme(page)).toBe('light');
    expect(await background(page)).toBe('rgb(247, 245, 241)');
  });

  test('Light and Dark override the system and survive a reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page, '#/settings');
    await page.getByRole('radio', { name: t.settings.themes.dark }).check();
    expect(await theme(page)).toBe('dark');
    expect(await background(page)).toBe('rgb(25, 25, 25)');
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    expect(await theme(page)).toBe('dark');
    await page.getByRole('radio', { name: t.settings.themes.light, exact: true }).check();
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await theme(page)).toBe('light');
    expect(await background(page)).toBe('rgb(247, 245, 241)');
  });

  test('the saved theme applies before the app script runs', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('vosli.theme', 'dark'));
    await page.route('**/assets/index-*.js', (route) => route.abort());
    await page.goto('./');
    expect(await theme(page)).toBe('dark');
    expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#191919');
  });
});

test.describe('layout', () => {
  test('no screen scrolls sideways at any width', async ({ page }) => {
    for (const screen of SCREENS) {
      await open(page, screen.hash);
      await atEachSize(page, [[320, 800], [360, 800], [390, 800], [768, 800], [1280, 800]], async (size) => expect.soft(await sidewaysScroll(page), `${screen.hash} at ${size}`).toBeLessThanOrEqual(0));
    }
  });

  test('menu is a bottom bar on phones and a sidebar on wide screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page);
    const nav = page.getByRole('navigation', { name: t.mainNav });
    expect((await nav.boundingBox())!.y).toBeGreaterThan(700);
    await expect(nav.getByRole('link')).toHaveCount(3);
    await page.setViewportSize({ width: 1280, height: 800 });
    const box = (await nav.boundingBox())!;
    expect(box.x).toBe(0);
    expect(box.height).toBe(800);
    expect(box.width).toBeLessThan(300);
    await expect(page.getByRole('link', { name: t.nav.settings })).toHaveCount(1);
  });

  test('storage protection is not asked for at startup, and Settings has no row about it', async ({ page }) => {
    await page.addInitScript(() => {
      const counter = window as unknown as { persistAsked: number };
      counter.persistAsked = 0;
      StorageManager.prototype.persist = async () => {
        counter.persistAsked++;
        return false;
      };
    });
    await open(page, '#/settings');
    // Asked once a word is saved instead, as the backup tests below check.
    expect(await page.evaluate(() => (window as unknown as { persistAsked: number }).persistAsked)).toBe(0);
    await expect(page.getByRole('main')).not.toContainText('Depolama');
    await expect(page.getByRole('main')).not.toContainText('Kalıcı');
    await expect(page.getByRole('button', { name: t.settings.download })).toBeVisible();
    await expect(page.getByRole('button', { name: t.settings.restore })).toBeVisible();
  });

  test('the bottom menu does not cover the last content', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 560 });
    await open(page, '#/settings/sources');
    // The last credit is the last content on the page.
    await page.locator('.source').last().scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const text = (await page.locator('.source').last().boundingBox())!;
    const nav = (await page.getByRole('navigation', { name: t.mainNav }).boundingBox())!;
    expect(text.y + text.height).toBeLessThanOrEqual(nav.y);
  });

  test('menu and buttons meet the 44px touch target', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await open(page, '#/settings');
    const sizes = await page.locator('.nav-link, .icon-btn, .btn, .row-press, .segmented span').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    const visible = sizes.filter((height) => height > 0); // Phone-only and sidebar-only controls are not rendered here.
    expect(visible.length).toBeGreaterThanOrEqual(5);
    for (const height of visible) expect(height).toBeGreaterThanOrEqual(44);
  });
});

test.describe('the version', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

  for (const locale of ['en', 'tr', 'de']) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`closes Settings below About, centered and quiet, in ${locale}, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.addInitScript((value) => localStorage.setItem('vosli.locale', value), locale);
        await open(page, '#/settings');
        const line = page.locator('.app-version');
        await expect(line).toHaveText(`Vosli ${version}`);
        await atEachSize(page, [[320, 640], [390, 844], [390, 844, 32], [1280, 800]], async (size) => {
          await line.scrollIntoViewIfNeeded();
          const [text, screen, about] = [(await line.boundingBox())!, (await page.locator('.screen').boundingBox())!, (await page.locator('.list-section').last().boundingBox())!];
          expect.soft(text.y, size).toBeGreaterThan(about.y + about.height);
          expect.soft(Math.abs(text.x + text.width / 2 - (screen.x + screen.width / 2)), size).toBeLessThanOrEqual(1);
          // Read in full: not under the phone's tab bar at the end of the page.
          await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
          expect.soft(await line.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
          }), size).toBe(true);
          expect.soft(await sidewaysScroll(page), size).toBe(0);
        });
        expect(await accessibilityProblems(page)).toEqual([]);
      });
    }
  }
});

test.describe('typography', () => {
  test('uses Fira Sans, including Turkish and German letters', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Fira Sans');
    const loaded = await page.evaluate(async () => {
      await Promise.all(['400', '500', '600'].flatMap((w) => [document.fonts.load(`${w} 16px "Fira Sans"`, 'ağşıİ'), document.fonts.load(`${w} 16px "Fira Sans"`, 'äöüß')]));
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.family.includes('Fira Sans') && f.status === 'loaded').length;
    });
    expect(loaded).toBeGreaterThanOrEqual(6);
  });
});

test.describe('accessibility', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`no automatically detectable problems in ${colorScheme}`, { tag: '@smoke' }, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      for (const screen of SCREENS) {
        await open(page, screen.hash);
        await page.evaluate(() => document.fonts.ready);
        expect(await accessibilityProblems(page), screen.hash).toEqual([]);
      }
    });
  }
});

// ---- Helpers that use IndexedDB directly: the production page exposes no test hooks.
async function putWord(page: Page, id: string, term: string) {
  await writeTables(page, { words: [wordRecord(uuid(id), term, null, 'çeviri')] });
}

const readWords = (page: Page) =>
  readTable<{ term: string }>(page, 'words').then((words) => words.map((word) => word.term).sort());

test.describe('backup and restore through the interface', () => {
  test.skip(({ isMobile }) => isMobile, 'Covered on desktop; downloads differ on mobile emulation');

  test('downloads a backup, then restores it over changed data', { tag: '@smoke' }, async ({ page }) => {
    await open(page, '#/settings');
    await putWord(page, 'a', 'Fuß');

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t.settings.download }).click()]);
    expect(download.suggestedFilename()).toMatch(/^vosli-backup-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text).toContain('Fuß');
    await expect(page.getByTestId('last-backup')).not.toHaveText(t.settings.never);

    await putWord(page, 'b', 'Später');
    expect(await readWords(page)).toEqual(['Fuß', 'Später']);

    await page.locator('input[type=file]').setInputFiles({ name: 'yedek.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    const dialog = page.getByRole('dialog', { name: t.restore.title });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: t.common.cancel })).toBeVisible();

    const [safety] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: t.restore.confirm }).click()]);
    expect(safety.suggestedFilename()).toMatch(/^vosli-backup-before-restore-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/);
    await expect(page.getByRole('status').filter({ hasText: t.restore.done })).toBeVisible();
    expect(await readWords(page)).toEqual(['Fuß']);
  });

  test('cancelling a restore changes nothing', async ({ page }) => {
    await open(page, '#/settings');
    await putWord(page, 'a', 'Fuß');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t.settings.download }).click()]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    await putWord(page, 'b', 'Später');
    await page.locator('input[type=file]').setInputFiles({ name: 'y.json', mimeType: 'application/json', buffer: Buffer.concat(chunks) });
    const dialog = page.getByRole('dialog', { name: t.restore.title });
    await dialog.getByRole('button', { name: t.common.cancel }).click();
    await expect(dialog).toBeHidden();
    expect(await readWords(page)).toEqual(['Fuß', 'Später']);
  });

  test.describe('in Istanbul', () => {
    test.use({ timezoneId: 'Europe/Istanbul' });
    // 21:30 UTC on 25 November 2026 is 00:30 on 26 November on an Istanbul clock.
    const MADE = Date.UTC(2026, 10, 25, 21, 30);
    // Safari joins the date and the time with "at", Chromium with a comma.
    const LOCAL = /^Nov 26, 2026(?:,| at) 12:30\sAM$/u;

    test('a backup is named, listed and offered for restore by the local time it was made', async ({ page }) => {
      await page.clock.setFixedTime(MADE);
      await open(page, '#/settings');
      await putWord(page, 'a', 'Fuß');
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t.settings.download }).click()]);
      expect(download.suggestedFilename()).toBe('vosli-backup-2026-11-26-00-30.json');
      await expect(page.getByTestId('last-backup')).toHaveText(LOCAL);
      const chunks: Buffer[] = [];
      for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
      const text = Buffer.concat(chunks).toString('utf8');
      // Stored as the moment itself, the same in every zone.
      expect(JSON.parse(text).exportedAt).toBe(MADE);

      // Restored two days later: the dialog and Settings name when the backup was made, not when it is restored.
      await page.clock.setFixedTime(MADE + 2 * 24 * 60 * 60 * 1000);
      await page.locator('input[type=file]').setInputFiles({ name: 'yedek.json', mimeType: 'application/json', buffer: Buffer.from(text) });
      const dialog = page.getByRole('dialog', { name: t.restore.title });
      await expect(dialog.locator('dd').first()).toHaveText(LOCAL);
      await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: t.restore.confirm }).click()]);
      await expect(page.getByRole('status').filter({ hasText: t.restore.done })).toBeVisible();
      await page.goto('./#/settings');
      await expect(page.getByTestId('last-backup')).toHaveText(LOCAL);
    });
  });

  test('rejects an invalid file and keeps data', async ({ page }) => {
    await open(page, '#/settings');
    await putWord(page, 'a', 'Fuß');
    await page.locator('input[type=file]').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"other"}') });
    await expect(page.getByRole('status').filter({ hasText: t.restore.errors.not_a_backup })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await readWords(page)).toEqual(['Fuß']);
  });

  test('a file the browser cannot open is explained, and nothing changes', async ({ page }) => {
    await open(page, '#/settings');
    await putWord(page, 'a', 'Fuß');
    await page.evaluate(() => {
      File.prototype.text = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'cloud.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect(page.getByRole('status').filter({ hasText: t.restore.unreadable })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await readWords(page)).toEqual(['Fuß']);
  });

  test('damaged data is saved with a warning and does not count as a backup', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Downloads differ on mobile emulation; covered on desktop and by unit tests');
    await open(page, '#/settings');
    await putWord(page, 'a', '');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t.settings.download }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.json$/);
    await expect(page.getByRole('status').filter({ hasText: t.settings.downloadDamaged })).toBeVisible();
    await expect(page.getByTestId('last-backup')).toHaveText(t.settings.never);
    await page.reload();
    await expect(page.getByTestId('last-backup')).toHaveText(t.settings.never);
  });

  test('lasting storage is asked for once a word is saved, not at startup', async ({ page }) => {
    await page.addInitScript(() => {
      const asked = { count: 0 };
      Object.assign(globalThis, { asked });
      // On the prototype: Safari may hand out a new navigator.storage, without what was set on the old one.
      StorageManager.prototype.persisted = () => Promise.resolve(false);
      StorageManager.prototype.persist = () => {
        asked.count++;
        return Promise.resolve(false);
      };
    });
    const asked = () => page.evaluate(() => (globalThis as unknown as { asked: { count: number } }).asked.count);
    await open(page, '#/dictionary/new');
    expect(await asked()).toBe(0);
    await page.getByLabel(t.lang.de.word, { exact: true }).fill('gehen');
    await page.getByLabel(t.lang.de.meaning).first().fill('gitmek');
    await page.getByRole('button', { name: t.common.save }).click();
    await expect.poll(() => readWords(page)).toEqual(['gehen']);
    await expect.poll(asked).toBe(1);
  });

  test('home shows a reminder once older words have no backup', async ({ page }) => {
    await open(page);
    await expect(page.getByText(t.home.backupDue)).toHaveCount(0);
    await putWord(page, 'a', 'Fuß');
    await page.reload();
    await expect(page.getByText(t.home.backupDue)).toBeVisible();
  });
});

test.describe('data safety in the app', () => {
  test('explains a newer database and leaves it unchanged', async ({ page }) => {
    await open(page);
    await putWord(page, 'a', 'Fuß');
    // Upgrade the stored database as a newer release would.
    await page.evaluate(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.open(name, 90);
          req.onerror = () => reject(req.error);
          req.onupgradeneeded = () => req.result.createObjectStore('futureTable');
          req.onsuccess = () => {
            req.result.close();
            resolve();
          };
        }),
      DB_NAME,
    );
    await expect(page.getByTestId('db-error')).toHaveText(t.dbError.closed);
    await page.reload();
    await expect(page.getByTestId('db-error')).toHaveText(t.dbError.newer);
    expect(await readWords(page)).toEqual(['Fuß']);
    expect(await page.evaluate(async (name) => (await indexedDB.databases()).find((d) => d.name === name)?.version, DB_NAME)).toBe(90);
  });

  test('never opens, changes or deletes a database another release left under its own name', async ({ page }) => {
    const older = (write: boolean) =>
      page.evaluate(
        (put) =>
          new Promise<unknown[]>((resolve, reject) => {
            const req = indexedDB.open('vosli');
            req.onerror = () => reject(req.error);
            req.onupgradeneeded = () => req.result.createObjectStore('words', { keyPath: 'id' });
            req.onsuccess = () => {
              const tx = req.result.transaction('words', 'readwrite');
              if (put) tx.objectStore('words').put({ id: 'old', lemma: 'Haus' });
              const rows = tx.objectStore('words').getAll();
              tx.oncomplete = () => {
                req.result.close();
                resolve(rows.result);
              };
            };
          }),
        write,
      );
    await open(page);
    await older(true);
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await putWord(page, 'a', 'Fuß');
    expect(await older(false)).toEqual([{ id: 'old', lemma: 'Haus' }]);
    expect(await readWords(page)).toEqual(['Fuß']);
  });

  test('data survives a reload', { tag: '@smoke' }, async ({ page }) => {
    await open(page);
    await putWord(page, 'a', 'Fuß');
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    expect(await readWords(page)).toEqual(['Fuß']);
  });
});

test.describe('offline', () => {
  test('the installed app and fonts work without a connection', { tag: '@smoke' }, async ({ page, context }) => {
    await open(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.home.title);
    await page.getByRole('navigation', { name: t.mainNav }).getByRole('link', { name: t.nav.dictionary }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.dictionary.title);
    const fontOk = await page.evaluate(async () => {
      const faces = await document.fonts.load('600 16px "Fira Sans"', 'ağşıİäöüß');
      return faces.length > 0 && faces.every((f) => f.status === 'loaded');
    });
    expect(fontOk).toBe(true);
    await context.setOffline(false);
  });
});

test('on a phone every setting has its label on top and a full-width control below, in every language', async ({ page }) => {
  await page.goto('./#/settings');
  const rows = page.locator('.row-setting');
  await expect(rows).toHaveCount(4);
  const layout = () => rows.evaluateAll((all) => all.map((row) => {
    const style = getComputedStyle(row);
    const inner = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const title = row.querySelector('.row-title')!.getBoundingClientRect();
    const control = row.querySelector('.segmented')!.getBoundingClientRect();
    const options = [...row.querySelectorAll('.segmented label')].map((label) => Math.round(label.getBoundingClientRect().y));
    return { below: control.y >= title.bottom, aligned: Math.abs(control.x - title.x) < 1, full: Math.abs(control.width - inner) < 1, stacked: new Set(options).size === options.length, oneRow: new Set(options).size === 1 };
  }));
  const each = (stacked: boolean) => Array.from({ length: 4 }, () => ({ below: true, aligned: true, full: true, stacked, oneRow: !stacked }));
  for (const name of ['Türkçe', 'Deutsch', 'English']) {
    await page.locator('.row-setting').first().locator('label').filter({ hasText: name }).click();
    for (const width of [320, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(layout).toEqual(each(false));
    }
  }
  // Enlarged text turns every control of names at once, never only some. The goal is numbers, which fit.
  await setTextSize(page, 32);
  await expect.poll(layout).toEqual(each(true).map((row, index) => (index === 2 ? each(false)[0] : row)));
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});
