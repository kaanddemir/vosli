import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { BASE, ORIGIN } from '../site/address';
import { LANGS, STRINGS } from '../site/src/i18n';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';

const repo = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8');

test('the address has a slash where every link expects one', () => {
  expect(ORIGIN).toMatch(/^https:\/\/[^/]+$/u);
  expect(BASE).toMatch(/^\/(?:[^/]+\/)?$/u);
});

test('one version stands for the app and the website, in package.json', () => {
  const { version } = JSON.parse(read('package.json')) as { version: string };
  const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version?: string }> };
  expect([lock.version, lock.packages['']!.version]).toEqual([version, version]);
  expect(JSON.parse(read('site/package.json'))).not.toHaveProperty('version');
});

test('the colors the website shares with the app are the same', () => {
  const full = (value: string) => value.replace(/^#(.)(.)(.)$/u, '#$1$1$2$2$3$3');
  const tokens = (css: string, from: string) => {
    const block = css.slice(css.indexOf(from) + from.length);
    return new Map([...block.slice(0, block.indexOf('}')).matchAll(/--([\w-]+):\s*(#[\da-f]+);/gu)].map(([, name, value]) => [name!, full(value!)]));
  };
  const [app, site] = [read('src/styles/tokens.css'), read('site/src/styles/tokens.css')];
  for (const [ours, theirs] of [[':root {', ':root {'], ["[data-theme='dark'] {", '(prefers-color-scheme: dark) {\n  :root {']] as const) {
    const [mine, shared] = [tokens(app, ours), [...tokens(site, theirs)].filter(([name]) => name !== 'line')];
    expect(shared.length).toBeGreaterThan(10);
    for (const [name, value] of shared) expect(mine.get(name), name).toBe(value);
  }
});

describe('the website in three languages', () => {
  const texts = (value: unknown, path = ''): [string, string][] =>
    typeof value === 'string' ? [[path, value]] : Object.entries(value as object).flatMap(([key, item]) => texts(item, `${path}.${key}`));

  test('says everything in each, with nothing left empty or in English', () => {
    const english = texts(STRINGS.en);
    // The same on purpose: the example word and addresses.
    const same = english.filter(([path, text]) => path === '.demo.wordValue' || path.endsWith('.href') || text === 'curiosity' || text === 'heykaan.dev@gmail.com').map(([path]) => path);
    for (const lang of LANGS) {
      const own = texts(STRINGS[lang]);
      expect(own.map(([path]) => path), lang).toEqual(english.map(([path]) => path));
      for (const [i, [path, text]] of own.entries()) {
        expect(text.trim(), `${lang}${path}`).not.toBe('');
        if (lang !== 'en' && !same.includes(path)) expect(text, `${lang}${path}`).not.toBe(english[i]![1]);
      }
    }
  });

  test('uses the app’s own names for what it describes', () => {
    for (const [lang, app] of [['en', en], ['tr', tr], ['de', de]] as const) {
      const site = STRINGS[lang];
      expect(site.slogan).toBe(app.welcome.introTitle);
      expect(JSON.stringify(site.privacy)).toContain(app.settings.reset);
    }
  });

  test('search results and shared links describe it in the approved words, and the app keeps its short name', () => {
    const approved = {
      en: ['Vosli: Vocabulary App for Your Own Words', 'Choose the words you want to learn, in any language. Add them yourself or import a list, sort them into collections and practice with flashcards, typing and tests.'],
      tr: ['Vosli: Kişisel Kelime Ezberleme Uygulaması', 'Öğreneceğin kelimeleri, hangi dilde olursa olsun, sen seç. Tek tek ekle veya listeni içe aktar, koleksiyonlara ayır; kartlarla, yazarak ve testle çalış.'],
      de: ['Vosli: Vokabeltrainer für eigene Vokabeln', 'Wähle selbst, welche Vokabeln du lernst, in jeder Sprache. Gib sie ein oder importiere eine Liste, ordne sie in Sammlungen und übe mit Karteikarten, Tippen und Tests.'],
    };
    for (const [lang, app] of [['en', en], ['tr', tr], ['de', de]] as const) {
      const { title, description, tagline, hero } = STRINGS[lang];
      expect([title, description], lang).toEqual(approved[lang]);
      // The page opens with what Vosli is, as the app's own title says it.
      const kind = tagline.replace(/\.$/u, '');
      expect(hero.kind.startsWith(kind), lang).toBe(true);
      expect(kind.toLocaleLowerCase(lang), lang).toContain(app.documentTitle.replace('Vosli: ', '').toLocaleLowerCase(lang));
      // No learning language, price, account or storage: those can change, and belong in the questions.
      for (const text of [title, description, hero.kind]) expect(text, lang).not.toMatch(/German|English|Almanca|İngilizce|Deutsch|Englisch|free|account|sync|browser|ücretsiz|hesap|tarayıcı|kostenlos|Konto|Anmeldung/iu);
    }
  });

  test('says the same in PRIVACY.md as on the English privacy page', () => {
    const { title, intro, updated, sections } = STRINGS.en.privacy;
    const parts = sections.flatMap(({ title: heading, paragraphs, links = [] }) => [`## ${heading}`, ...paragraphs, ...links.map(({ text, href }) => `[${text}](${href})`)]);
    expect(read('PRIVACY.md').trim().split('\n\n')).toEqual([`# ${title}`, intro, ...parts, updated]);
  });

  test('has a sharing image in each, with its slogan and description, and says so', () => {
    for (const lang of LANGS) {
      const { slogan, tagline, imageAlt } = STRINGS[lang];
      const svg = read(`design/og/vosli-general${lang === 'en' ? '' : `-${lang}`}.svg`);
      const kind = tagline.replace(/\.$/u, '');
      expect(svg, lang).toContain(`<title>Vosli: ${slogan} ${kind}</title>`);
      expect([...svg.matchAll(/<tspan[^>]*>([^<]+)</gu)].map(([, line]) => line).join(' '), lang).toBe(slogan);
      expect(svg, lang).toContain(`>${kind}</text>`);
      expect(imageAlt, lang).toContain(slogan);
      expect(imageAlt, lang).toContain(kind);
    }
    // The app's page shows the English one.
    expect(read('index.html')).toContain(`property="og:image:alt" content="${STRINGS.en.imageAlt}"`);
  });

  test('decides the 404 page’s language from the address, wherever the site lives', () => {
    const script = /<script is:inline[^>]*>([\s\S]*?)<\/script>/u.exec(read('site/src/pages/404.astro'))![1]!;
    const langAt = (base: string, pathname: string) => {
      const document = { documentElement: { lang: 'en' }, title: '' };
      new Function('base', 'titles', 'location', 'document', script)(base, { en: '', tr: '', de: '' }, { pathname }, document);
      return document.documentElement.lang;
    };
    for (const base of ['/vosli/', '/']) {
      for (const [path, lang] of [['tr/x', 'tr'], ['de/x/y', 'de'], ['de', 'de'], ['x', 'en'], ['x/tr/', 'en'], ['trip', 'en'], ['app/x', 'en'], ['constructor/', 'en']] as const) expect(langAt(base, base + path), base + path).toBe(lang);
    }
  });

  test('has the same screenshots in each', () => {
    const [first, ...rest] = LANGS.map((lang) => readdirSync(join(repo, 'site/src/screens', lang)).sort());
    expect(first).toHaveLength(12);
    for (const files of rest) expect(files).toEqual(first);
  });
});

test('no version of the website’s packages is left open', () => {
  const { dependencies } = JSON.parse(read('site/package.json')) as { dependencies: Record<string, string> };
  for (const [name, version] of Object.entries(dependencies)) expect(version, name).toMatch(/^\d+\.\d+\.\d+$/u);
});
