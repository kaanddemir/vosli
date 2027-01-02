import AxeBuilder from '@axe-core/playwright';
import { type Page } from '@playwright/test';
import { BASE, ORIGIN, SITE_URL } from '../site/address';
import { LANGS, NAMES, STRINGS, type Lang } from '../site/src/i18n';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { expect, test } from './fixtures';
import { writeTables } from './library';
import { publish } from './publish';

const APP = { en, tr, de };

// A new visitor: nothing is stored before the page opens.
test.use({ existingLearner: false });

/** The public pages of site/, as they are published around the app. */
const pathOf = (lang: Lang, page = '') => `${BASE}${lang === 'en' ? '' : `${lang}/`}${page}`;

/** Buttons fade to the other theme's colors. Their contrast counts once they have arrived. */
async function inScheme(page: Page, colorScheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await page.evaluate(() => new Promise(requestAnimationFrame).then(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished))));
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const lang of LANGS) {
  const t = STRINGS[lang];

  test(`${lang}: the landing page leads to the app, privacy and the other languages @smoke`, async ({ page, request }) => {
    const failed: string[] = [];
    page.on('response', (response) => response.status() >= 400 && failed.push(response.url()));
    page.on('pageerror', (error) => failed.push(String(error)));
    await page.goto(pathOf(lang));
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page).toHaveTitle(t.title);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.slogan);
    // Nothing of the drawing lies over the main button.
    await page.locator('.hero .btn').click({ trial: true, timeout: 5000 });
    // Every link and every place on a page that one points at exists.
    const links = await page.locator('a[href]').evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).href));
    const own = [...new Set(links)].filter((link) => link.startsWith(new URL(BASE, page.url()).href));
    expect(own.map((link) => new URL(link).pathname)).toEqual(expect.arrayContaining([`${BASE}app/`, pathOf(lang, 'privacy/'), ...LANGS.map((other) => pathOf(other))]));
    for (const link of own) {
      const response = await request.get(link);
      expect(response.status(), link).toBe(200);
      const id = new URL(link).hash.slice(1);
      // Below /app/ it is a place in the app, not on the page.
      if (id && !id.startsWith('/')) expect(await response.text(), link).toContain(`id="${id}"`);
    }
    // The other language's same page.
    const next = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]!;
    await page.locator('.lang summary').click();
    await page.locator('.lang').getByRole('link', { name: NAMES[next] }).click();
    await expect(page).toHaveURL(new RegExp(`${pathOf(next)}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STRINGS[next].slogan);
    expect(failed).toEqual([]);
  });

  test(`${lang}: a shared link shows the image and text of this language`, async ({ page, request }) => {
    const image = `og/vosli-general${lang === 'en' ? '' : `-${lang}`}.png`;
    for (const [path, title, description] of [['', t.title, t.description], ['privacy/', null, t.privacy.description]] as const) {
      await page.goto(pathOf(lang, path));
      const meta = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).getAttribute('content');
      for (const card of ['og', 'twitter']) {
        expect(await meta(`${card}:title`)).toBe(title ?? (await page.title()));
        expect(await meta(`${card}:description`)).toBe(description);
        expect(await meta(`${card}:image`)).toBe(`${ORIGIN}${BASE}${image}`);
        expect(await meta(`${card}:image:alt`)).toBe(t.imageAlt);
      }
      expect(await meta('twitter:card')).toBe('summary_large_image');
    }
    const response = await request.get(`${BASE}${image}`);
    expect(response.headers()['content-type']).toContain('image/png');
  });

  test(`${lang}: search engines learn each page's address and its other languages`, async ({ page, request }) => {
    const sitemap = await (await request.get(`${BASE}sitemap.xml`)).text();
    for (const path of ['', 'privacy/']) {
      await page.goto(pathOf(lang, path));
      const url = ORIGIN + pathOf(lang, path);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', url);
      expect(await page.locator('meta[property="og:url"]').getAttribute('content')).toBe(url);
      // The same list on every version, itself included, so the links are mutual.
      expect(await page.locator('link[rel=alternate]').evaluateAll((links) => links.map((link) => [link.getAttribute('hreflang'), link.getAttribute('href')]))).toEqual([...LANGS.map((other) => [other, ORIGIN + pathOf(other, path)]), ['x-default', ORIGIN + pathOf('en', path)]]);
      expect(sitemap).toContain(`<loc>${url}</loc>`);
      const data = await page.locator('script[type="application/ld+json"]').allTextContents();
      expect(data.map((text) => JSON.parse(text))).toEqual(lang === 'en' && path === '' ? [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'Vosli', url: SITE_URL }] : []);
      for (const icon of await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href))) expect((await request.get(icon)).status(), icon).toBe(200);
    }
  });

  test(`${lang}: someone new is welcomed in this language, and everyone else keeps theirs @smoke`, async ({ page }) => {
    const welcome = page.locator('dialog.welcome-dialog');
    const stored = () => page.evaluate(() => localStorage.getItem('vosli.locale'));
    await page.goto(pathOf(lang));
    for (const link of await page.locator('a', { hasText: t.open }).or(page.locator('a', { hasText: t.start })).all()) {
      expect(new URL(await link.evaluate((a) => (a as HTMLAnchorElement).href)).search).toBe(lang === 'en' ? '' : `?lang=${lang}`);
    }
    await page.locator('.top .btn').click();
    await expect(welcome.getByRole('heading', { level: 2 })).toHaveText(APP[lang].welcome.title);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(welcome.locator('[name=welcome-locale]:checked')).toHaveValue(lang);
    // A suggestion until the welcome is finished, like any language tried there.
    expect(await stored()).toBeNull();

    // Someone who chose another language comes through the same link.
    const chosen = lang === 'de' ? 'tr' : 'de';
    await page.evaluate((value) => localStorage.setItem('vosli.locale', value), chosen);
    await page.reload();
    await expect(welcome.getByRole('heading', { level: 2 })).toHaveText(APP[chosen].welcome.title);

    // Someone who finished the start without ever saving a language still has the default.
    await page.evaluate(() => localStorage.removeItem('vosli.locale'));
    await writeTables(page, { meta: [{ key: 'onboarding', value: { via: 'welcome', at: 1 } }] });
    await page.reload();
    await expect(page.getByRole('navigation', { name: APP.en.mainNav })).toBeVisible();
    await expect(welcome).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await stored()).toBeNull();
  });

  test(`${lang}: the demonstration asks the visitor's own word and keeps it on the page`, async ({ page }) => {
    await page.goto(pathOf(lang));
    const sent: string[] = [];
    page.on('request', (request) => request.resourceType() !== 'image' && sent.push(request.url()));
    const word = page.locator('[name=w]');
    await word.fill('kedi');
    await word.press('Tab');
    await page.keyboard.type('cat');
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder(t.demo.answer)).toBeFocused();
    await expect(page.locator('.ask')).toHaveText('cat');
    await page.keyboard.type('Kedi ');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toHaveText(`✓ ${t.demo.correct}`);
    await expect(page.getByRole('link', { name: t.start }).last()).toBeVisible();
    await page.getByRole('button', { name: t.demo.again }).click();
    await page.getByRole('button', { name: t.demo.ask }).click();
    await page.getByRole('button', { name: t.demo.show }).click();
    await expect(page.getByRole('status')).toHaveText(`${t.demo.correctAnswer} kedi`);
    expect(sent).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await indexedDB.databases()).length])).toEqual([0, 0, '', 0]);
  });

  test(`${lang}: the privacy page gives a contact address and holds no license texts`, async ({ page }) => {
    await page.goto(pathOf(lang, 'privacy/'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.privacy.title);
    await expect(page.locator('main h2')).toHaveText(t.privacy.sections.map(({ title }) => title));
    await expect(page.locator('main a[href^="mailto:"]')).toHaveAttribute('href', 'mailto:heykaan.dev@gmail.com');
    await expect(page.locator('main a[href*="LICENSE"], main a[href*="licenses"]')).toHaveCount(0);
  });

  test(`${lang}: pages fit from 320 px and at 200% text, and are accessible in both themes`, async ({ page }) => {
    for (const path of ['', 'privacy/']) {
      await page.goto(pathOf(lang, path));
      for (const [width, size] of [[320, 100], [320, 200], [390, 200], [768, 100], [768, 200], [1024, 100], [1440, 100]] as const) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate((percent) => (document.documentElement.style.fontSize = `${percent}%`), size);
        expect(await overflow(page), `${path} at ${width}px, ${size}%`).toBe(0);
      }
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));
      for (const colorScheme of ['light', 'dark'] as const) {
        await inScheme(page, colorScheme);
        expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
      }
    }
  });
}

for (const lang of LANGS) {
  test(`${lang}: the screens past the edge of a phone are reached by keyboard, and are no stop where all are in view`, async ({ page, browserName }) => {
    const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(pathOf(lang));
    const row = page.getByRole('list', { name: STRINGS[lang].how.title });
    await expect(row).toHaveAttribute('tabindex', '0');
    // From the last control before it, whatever that is.
    await page.evaluate(() => {
      const before = [...document.querySelectorAll<HTMLElement>('main :is(a, button, input, textarea)')].filter((el) => el.checkVisibility({ visibilityProperty: true }) && el.compareDocumentPosition(document.querySelector('.row')!) & Node.DOCUMENT_POSITION_FOLLOWING);
      before.at(-1)!.focus();
    });
    await page.keyboard.press(next);
    await expect(row).toBeFocused();
    expect(await row.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    await expect(async () => {
      await page.keyboard.press('ArrowRight');
      await expect(row.getByRole('listitem').last()).toBeInViewport({ ratio: 0.9, timeout: 300 });
    }).toPass();
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
    await page.keyboard.press(next);
    await expect(row).not.toBeFocused();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(row).not.toHaveAttribute('tabindex');
  });
}

test('works by keyboard: skip link, language list, Escape', async ({ page, browserName }) => {
  // Safari reaches links with Option+Tab, unless its setting says otherwise.
  const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.goto(BASE);
  await page.keyboard.press(next);
  await expect(page.getByRole('link', { name: STRINGS.en.skip })).toBeFocused();
  await expect(page.locator('.skip')).toBeInViewport();
  const summary = page.locator('.lang summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.lang')).toHaveAttribute('open', '');
  await page.keyboard.press(next);
  await expect(page.locator('.lang a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.lang')).not.toHaveAttribute('open', '');
  await expect(summary).toBeFocused();
});

test('says nothing is there for an unknown address, and asks search engines to stay away from this build', async ({ page, request }) => {
  expect((await request.get(`${BASE}nowhere/`)).status()).toBe(404);
  for (const path of [...LANGS.flatMap((lang) => [pathOf(lang), pathOf(lang, 'privacy/')]), `${BASE}app/`]) {
    await page.goto(path);
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  }
});

test('the sitemap lists the public pages only, and robots.txt points to it and blocks nothing', async ({ request }) => {
  const sitemap = await request.get(`${BASE}sitemap.xml`);
  expect(sitemap.headers()['content-type']).toContain('xml');
  const listed = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/gu)].map(([, url]) => url!);
  expect(listed).toEqual(['', 'privacy/'].flatMap((path) => LANGS.map((lang) => ORIGIN + pathOf(lang, path))));
  const robots = await (await request.get(`${BASE}robots.txt`)).text();
  expect(robots).toContain(`Sitemap: ${SITE_URL}sitemap.xml`);
  expect(robots).not.toContain('Disallow');
});

test.describe('the app below the website', () => {
  test('installs into /app/, opens there, and leaves the website alone, also offline', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Install details are read through Chromium, and Playwright WebKit cannot run service workers offline here');
    await page.goto(`${BASE}app/`);
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(new URL(scope).pathname).toBe(`${BASE}app/`);
    const session = await context.newCDPSession(page);
    const manifest = await session.send('Page.getAppManifest');
    const { start_url, scope: covered } = JSON.parse(manifest.data!) as { start_url: string; scope: string };
    expect([start_url, covered].map((path) => new URL(path, manifest.url).pathname)).toEqual([`${BASE}app/`, `${BASE}app/`]);
    expect((await session.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]);

    await page.goto(BASE);
    expect(await page.evaluate(() => [navigator.serviceWorker.controller, document.querySelector('link[rel=manifest]')])).toEqual([null, null]);
    await page.goto(`${BASE}app/`);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    // No website file is part of the installation.
    const stored = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).map(({ url }) => new URL(url).pathname)))).flat());
    expect(stored.length).toBeGreaterThan(40);
    expect(stored.filter((path) => !path.startsWith(`${BASE}app/`))).toEqual([]);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('dialog.welcome-dialog')).toBeVisible();
    for (const file of ['dictionary/de/lemmas.txt', 'dictionary/en/words.txt', 'pronunciation/de/credits.txt', 'pronunciation/en/recordings.txt', 'LICENSE.txt', 'third-party-licenses.txt']) {
      expect(await page.evaluate(async (path) => (await fetch(path)).ok, `./${file}`), file).toBe(true);
    }
    await expect(page.goto(BASE)).rejects.toThrow();
  });
});

test.describe('an address that does not exist', () => {
  const SHELL = '#app';

  for (const lang of LANGS) {
    test(`${lang}: gets the 404 page in the address’s language, with ways on`, async ({ page }) => {
      const site = await publish();
      try {
        const root = site.url.slice(0, -BASE.length);
        const t = STRINGS[lang];
        for (const path of ['nowhere', 'nowhere/', 'deep/er/still']) {
          const failed: string[] = [];
          page.removeAllListeners('response');
          page.on('response', (response) => response.status() >= 400 && failed.push(new URL(response.url()).pathname));
          const response = await page.goto(root + pathOf(lang, path));
          expect(response!.status(), path).toBe(404);
          // The page itself is all that is missing: its styles, fonts and icon load from any depth.
          expect(failed).toEqual([pathOf(lang, path)]);
          await expect(page.locator('html')).toHaveAttribute('lang', lang);
          await expect(page).toHaveTitle(`${t.missing.title.slice(0, -1)} | Vosli`);
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.missing.title);
          await expect(page.getByRole('main')).toHaveCount(1);
        }
        await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
        for (const [width, size] of [[320, 100], [320, 200], [390, 100], [768, 200], [1440, 100]] as const) {
          await page.setViewportSize({ width, height: 800 });
          await page.evaluate((percent) => (document.documentElement.style.fontSize = `${percent}%`), size);
          expect(await overflow(page), `${width}px, ${size}%`).toBe(0);
        }
        await page.evaluate(() => (document.documentElement.style.fontSize = ''));
        for (const colorScheme of ['light', 'dark'] as const) {
          await inScheme(page, colorScheme);
          expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
        }
        const main = page.getByRole('main');
        await expect(main.getByRole('link', { name: t.open })).toHaveAttribute('href', `${BASE}app/${lang === 'en' ? '' : `?lang=${lang}`}`);
        await main.getByRole('link', { name: t.missing.home }).click();
        await expect(page).toHaveURL(root + pathOf(lang));
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.slogan);
      } finally {
        site.stop();
      }
    });
  }

  test('below /app/ is a 404 too, while the app itself opens from its worker, also offline', async ({ page, context, browserName }) => {
    const site = await publish();
    try {
      await page.goto(`${site.url}app/`);
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      for (const path of ['app/nowhere', 'app/nowhere/', 'app/deep/er', 'app/dictionary/de/', 'app/nowhere?lang=tr']) {
        const response = await page.goto(site.url + path);
        expect(response!.status(), path).toBe(404);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(STRINGS.en.missing.title);
        await expect(page.locator(SHELL)).toHaveCount(0);
      }
      const VALID = ['app/', 'app/index.html', 'app/?lang=de', 'app/?utm_source=x&y=1', 'app/#/settings', 'app/?lang=tr#/dictionary'];
      const opens = async (path: string) => {
        await page.goto('about:blank');
        const response = await page.goto(site.url + path);
        expect(response!.status(), path).toBe(200);
        await expect(page.locator(`${SHELL} main, ${SHELL} dialog`).first(), path).toBeVisible();
        return response!.fromServiceWorker();
      };
      for (const path of VALID) expect(await opens(path), path).toBe(true);
      if (browserName !== 'chromium') return;
      await context.setOffline(true);
      for (const path of VALID) expect(await opens(path), path).toBe(true);
    } finally {
      site.stop();
    }
  });
});

test.describe('the way back from the app', () => {
  test.use({ existingLearner: true });

  for (const lang of LANGS) {
    test(`${lang}: Settings opens the website in the app’s language, in a tab of its own`, async ({ page, context, request }) => {
      // The link holds the public address. Its page is answered from this build, so nothing leaves the computer.
      await context.route(`${SITE_URL}**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        const response = await request.get(pathname);
        await route.fulfill({ status: response.status(), headers: response.headers(), body: await response.body() });
      });
      await page.addInitScript((locale) => localStorage.setItem('vosli.locale', locale), lang);
      await page.goto('./#/settings');
      await page.evaluate(() => sessionStorage.setItem('probe', 'kept'));
      const link = page.getByRole('link', { name: APP[lang].settings.website, exact: true });
      await expect(link).toHaveAttribute('href', `${ORIGIN}${pathOf(lang)}`);
      const [opened] = await Promise.all([context.waitForEvent('page'), link.click()]);
      await expect(opened.locator('html')).toHaveAttribute('lang', lang);
      await expect(opened.getByRole('heading', { level: 1 })).toHaveText(STRINGS[lang].slogan);
      // The app stays as it was, and the new tab cannot reach it.
      expect(await opened.evaluate(() => window.opener)).toBeNull();
      await expect(page).toHaveURL(/#\/settings$/);
      expect(await page.evaluate(() => sessionStorage.getItem('probe'))).toBe('kept');
      // A font may still be on its way.
      await context.unrouteAll({ behavior: 'ignoreErrors' });
    });
  }

  test('the website is outside the installed app, which hands it to the browser', async ({ request }) => {
    const manifest = `${ORIGIN}${BASE}app/manifest.webmanifest`;
    const { scope } = (await (await request.get(`${BASE}app/manifest.webmanifest`)).json()) as { scope: string };
    for (const lang of LANGS) expect(`${ORIGIN}${pathOf(lang)}`.startsWith(new URL(scope, manifest).href)).toBe(false);
  });
});

test('the Turkish slogan breaks the same way before its font arrives, and stays centered', async ({ page }) => {
  const box = () => page.locator('.hero h1').evaluate((h1) => ({ height: h1.getBoundingClientRect().height, off: h1.getBoundingClientRect().left + h1.getBoundingClientRect().right - innerWidth }));
  for (const width of [390, 416, 424, 432]) {
    await page.setViewportSize({ width, height: 823 });
    await page.route('**/*.woff2', (route) => route.abort());
    await page.goto(pathOf('tr'));
    const before = await box();
    await page.unroute('**/*.woff2');
    await page.goto(pathOf('tr'));
    await page.evaluate(() => document.fonts.ready);
    const after = await box();
    expect(Math.abs(after.height - before.height), `at ${width}`).toBeLessThan(5);
    expect(Math.abs(after.off), `at ${width}`).toBeLessThan(2);
  }
});

test('the app fetches the extended font files only when a letter needs them, and has them offline', async ({ page, context, browserName }) => {
  const extended: string[] = [];
  page.on('request', (request) => request.url().includes('fira-sans-latin-ext') && extended.push(request.url()));
  await page.route('**/sw.js', (route) => route.abort());
  await page.goto(`${BASE}app/`);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(extended).toEqual([]);
  if (browserName !== 'chromium') return;
  await page.unroute('**/sw.js');
  await page.reload();
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await context.setOffline(true);
  const loaded = await page.evaluate(async () => {
    const faces = await Promise.all(['400', '500', '600'].flatMap((weight) => ['ß', 'ğ', 'ế'].map((letter) => document.fonts.load(`${weight} 16px 'Fira Sans'`, letter))));
    return faces.map((face) => face.length > 0 && face.every((one) => one.status === 'loaded'));
  });
  await context.setOffline(false);
  expect(loaded).toEqual(Array(9).fill(true));
});
