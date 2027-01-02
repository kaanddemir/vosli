import AxeBuilder from '@axe-core/playwright';
import { BASE, ORIGIN } from '../site/address';
import { LANGS, STRINGS, type Lang } from '../site/src/i18n';
import { LINKS } from '../site/src/i18n/en';
import { en } from '../src/i18n/en';
import { Cloud } from './cloud';
import { expect, test } from './fixtures';
import { readTable } from './library';
import { publish } from './publish';

/** The website without the app, as `npm run build:maintenance` builds it. */
const pathOf = (lang: Lang, page = '') => `${lang === 'en' ? '' : `${lang}/`}${page}`;
test.use({ existingLearner: false });

test.describe('the website', () => {
  let site: Awaited<ReturnType<typeof publish>>;
  test.beforeAll(async () => void (site = await publish('dist-maintenance')));
  test.afterAll(() => site.stop());

  for (const lang of LANGS) {
    const t = STRINGS[lang];
    const closed = t.maintenance;

    test(`${lang}: says why the app is not here, and no page leads into it`, async ({ page, request }) => {
      const failed: string[] = [];
      page.on('response', (response) => response.status() >= 400 && failed.push(response.url()));
      page.on('pageerror', (error) => failed.push(String(error)));
      for (const path of ['', 'privacy/']) {
        await page.goto(site.url + pathOf(lang, path));
        const status = page.locator('.top').getByText(closed.status, { exact: true });
        await expect(status).toBeVisible();
        expect(await status.evaluate((label) => label.closest('a, button, [tabindex], [role]:not(header)') === null)).toBe(true);
        const own = await page.locator('[href]').evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).href).filter((href) => href.startsWith(location.origin)));
        for (const link of new Set(own)) {
          expect(new URL(link).pathname).not.toMatch(/\/app(\/|$)/);
          expect((await request.get(link)).status(), link).toBe(200);
        }
        for (const text of [t.open, t.start]) await expect(page.getByRole('link', { name: text, exact: true })).toHaveCount(0);
        // What search engines read stays as it is.
        await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `${ORIGIN}${BASE}${pathOf(lang, path)}`);
        await expect(page.locator('link[rel=alternate]')).toHaveCount(LANGS.length + 1);
      }
      expect(failed).toEqual([]);
    });

    test(`${lang}: the privacy page says what it always does`, async ({ page }) => {
      await page.goto(site.url + pathOf(lang));
      await page.getByRole('link', { name: t.footer.privacy, exact: true }).click();
      await expect(page.locator('main .lead')).toHaveText(t.privacy.intro);
      await expect(page.locator('main h2')).toHaveText(t.privacy.sections.map(({ title }) => title));
      for (const href of [LINKS.googlePrivacy, LINKS.supabasePrivacy]) await expect(page.locator(`main a[href="${href}"]`)).toBeVisible();
    });

    test(`${lang}: the main button leads to the demonstration, which works to its end`, async ({ page }) => {
      await page.goto(site.url + pathOf(lang));
      await expect(page.getByText(closed.note)).toBeVisible();
      expect(await page.locator('.faq details p').allTextContents()).toEqual(t.questions.items.map(({ answer }) => answer));
      await page.getByRole('link', { name: t.demo.title }).click();
      const word = page.locator('[name=w]');
      await expect(word).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: t.demo.ask })).toBeInViewport({ ratio: 1 });
      await word.fill('kedi');
      await page.locator('[name=m]').fill('cat');
      await page.getByRole('button', { name: t.demo.ask }).click();
      await page.getByPlaceholder(t.demo.answer).fill('kedi');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status')).toHaveText(`✓ ${t.demo.correct}`);
      await expect(page.locator('.after').getByRole('link')).toHaveCount(0);
      await page.getByRole('button', { name: t.demo.again }).click();
      await expect(word).toBeFocused();
    });

    test(`${lang}: fits from 320 px and at 200% text, and is accessible in both themes, the 404 page too`, async ({ page }) => {
      for (const path of ['', 'privacy/', 'nowhere']) {
        await page.goto(site.url + pathOf(lang, path));
        for (const [width, size] of [[320, 100], [320, 200], [390, 100], [768, 200], [1440, 100]] as const) {
          await page.setViewportSize({ width, height: 800 });
          await page.evaluate((percent) => void (document.documentElement.style.fontSize = `${percent}%`), size);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} ${width}px ${size}%`).toBeLessThanOrEqual(0);
        }
        await page.evaluate(() => document.documentElement.removeAttribute('style'));
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          await page.evaluate(() => new Promise(requestAnimationFrame).then(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished))));
          expect((await new AxeBuilder({ page }).analyze()).violations, `${path} ${colorScheme}`).toEqual([]);
        }
      }
    });
  }

  test('the app is not there: its address and files answer 404, with a page that does not offer it', async ({ page, request }) => {
    for (const path of ['app', 'app/', 'app/index.html', 'app/?lang=tr', 'app/sw.js', 'app/manifest.webmanifest', 'app/deep/er', 'app/dictionary/de/lemmas.txt', 'sw.js', 'manifest.webmanifest']) expect((await request.get(site.url + path)).status(), path).toBe(404);
    expect((await page.goto(`${site.url}app/`))!.status()).toBe(404);
    await expect(page.locator('a[href*="/app"]')).toHaveCount(0);
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  });
});

test.describe('during maintenance', () => {
  test('the app’s address says so in the language of the link, or else of the browser', async ({ browser }) => {
    const site = await publish('dist-maintenance');
    try {
      for (const [locale, path, lang] of [['tr-TR', 'app/', 'tr'], ['de-AT', 'app', 'de'], ['fr-FR', 'app/', 'en'], ['tr-TR', 'app/?lang=de', 'de'], ['de-DE', 'app/?lang=xx#/sign-in', 'de'], ['tr-TR', 'nowhere', 'en'], ['en-US', 'de/nowhere', 'de']] as const) {
        const context = await browser.newContext({ locale });
        const page = await context.newPage();
        expect((await page.goto(site.url + path))!.status(), path).toBe(404);
        const { title, note } = STRINGS[lang].maintenance;
        await expect(page.getByRole('heading', { level: 1 }), `${locale} ${path}`).toHaveText(title);
        await expect(page.getByText(note)).toBeVisible();
        await expect(page).toHaveTitle(`${title.slice(0, -1)} | Vosli`);
        await context.close();
      }
    } finally {
      site.stop();
    }
  });

  test.describe('the installed app', () => {
    test.use({ existingLearner: true });

    test('opens, keeps and adds words, synchronizes, and is updated afterwards', async ({ page, context, browserName }) => {
      const cloud = await new Cloud().open(context);
      const site = await publish('dist');
      const t = en.account;
      const terms = async () => (await readTable<{ term: string }>(page, 'words')).map(({ term }) => term).sort();
      const add = async (term: string) => {
        await page.goto(`${site.url}app/#/dictionary/new`);
        await page.getByRole('textbox', { name: en.lang.de.word, exact: true }).fill(term);
        await page.getByRole('textbox', { name: en.lang.de.meaning, exact: true }).fill('anlam');
        await page.getByRole('button', { name: en.common.save, exact: true }).click();
        await expect.poll(async () => (await terms()).includes(term)).toBe(true);
      };
      // In WebKit, requests of a page with a service worker pass the stand-in by, so nobody signs in there.
      const signedIn = browserName === 'chromium';
      const synchronized = async (words: number) => {
        if (!signedIn) return;
        await page.goto(`${site.url}app/#/settings/account`);
        // Not after the few seconds the app waits for further changes.
        await page.getByRole('button', { name: t.now }).click();
        await expect.poll(() => cloud.server.dump(cloud.idOf(cloud.person)).size).toBe(words);
      };
      const update = () => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update().then(() => 'found', () => 'failed'));
      try {
        await page.goto(`${site.url}app/#/settings/account`);
        await page.evaluate(() => navigator.serviceWorker.ready);
        await page.reload();
        await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
        if (signedIn) {
          await page.getByRole('button', { name: t.signIn }).click();
          await page.getByRole('button', { name: t.google }).click();
          await expect(page.getByTestId('sync-status')).toHaveText(t.status.done);
        }
        await add('vorher');
        await synchronized(1);

        site.replace('dist-maintenance');
        expect(await update()).toBe('failed');
        await page.goto('about:blank');
        expect((await page.goto(`${site.url}app/`))!.fromServiceWorker()).toBe(true);
        await add('danke');
        await synchronized(2);
        if (browserName === 'chromium') {
          await context.setOffline(true);
          await page.reload();
          await add('ohne');
          await context.setOffline(false);
          await synchronized(3);
        }
        const kept = await terms();

        site.replace('dist');
        expect(await update()).toBe('found');
        await page.reload();
        await expect(page.locator('h1')).toBeVisible();
        expect(await terms()).toEqual(kept);
        expect(kept).toEqual(browserName === 'chromium' ? ['danke', 'ohne', 'vorher'] : ['danke', 'vorher']);
      } finally {
        site.stop();
      }
    });
  });
});
