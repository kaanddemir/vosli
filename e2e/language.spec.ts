import { studyDayOf } from '../src/core/studyDay';
import { readFileSync } from 'node:fs';
import { type Page } from '@playwright/test';
import { expect, meetNewWords, test } from './fixtures';
import { readLibrary, withIds, withIdsIn, wordRecord, writeTables } from './library';
import { accessibilityProblems, atEachSize, overflowing, setTextSize } from './layout';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { LOCALE_NAMES, type Locale } from '../src/i18n/locale';
import type { Strings } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { buildPdf, tablePage, type VocabRow } from '../tests/support/pdfBuilder';

/**
 * The interface language. It changes menus, buttons and messages only: the learner's words, meanings, collections,
 * schedules and backups read and behave the same in every language.
 */

const STRINGS: Readonly<Record<Locale, Strings>> = { tr, en, de };
const LOCALES = ['tr', 'en', 'de'] as const;
const HTML_LANG: Readonly<Record<Locale, string>> = { tr: 'tr', en: 'en', de: 'de' };

const LOCALE_KEY = 'vosli.locale';
const DAY = 86_400_000;
const PAST = 1_700_000_000_000;

const word = (id: string, term: string, article: string | null, meanings: string[], extra: Record<string, unknown> = {}) => wordRecord(id, term, article, meanings, extra);
const fsrs = (dueAt: number) => ({ stability: 5, difficulty: 5, dueAt, lastReviewAt: dueAt - 5 * DAY, lastReviewDay: studyDayOf(dueAt - 5 * DAY), state: 2, learningStep: 0 });
const card = (wordId: string, track: string, due: number) => ({ wordId, track, fsrs: fsrs(due), schedulerVersion: 'vosli-v1/FSRS-6/ts-fsrs@6.0.0' });

const WORDS = [
  word('apfel', 'Apfel', 'der', ['elma'], { plural: 'die Äpfel' }),
  word('tuer', 'Tür', 'die', ['kapı'], { favoritedAt: 2 }),
  word('haus', 'Haus', 'das', ['ev']),
  word('bank', 'Bank', 'die', ['banka']),
  word('hund', 'Hund', 'der', ['köpek']),
  word('danke', 'danke', null, ['teşekkürler']),
];
const LIBRARY = {
  words: WORDS,
  collections: [{ id: 'g1', kind: 'custom', name: 'Şarkılar', position: 0, sourceId: null, createdAt: 1 }],
  collectionMembers: ['apfel', 'tuer'].map((wordId) => ({ collectionId: 'g1', wordId, addedAt: 1 })),
  cards: [card('hund', 'to_meaning', Date.now() + 30 * DAY)],
  reviewLogs: [{ id: 'log-1', mode: 'practice', wordId: 'apfel', track: 'to_meaning', at: PAST, result: 'correct' }],
};

/**
 * The learner's own text, which may be Turkish or German whatever the interface language is, and the language
 * names, each written in itself. Longest first, so parts of it are removed whole.
 */
const DATA = [...new Set([...WORDS.flatMap((w) => [w.term, ...w.meanings, w.plural ?? '']), 'Şarkılar', ...Object.values(LOCALE_NAMES)].filter(Boolean))].sort((a, b) => b.length - a.length);

/** Plain text of one language that another replaces, so a screen still showing it is caught even without telltale letters. */
function plainTexts(node: unknown, other: unknown, found: string[] = []): string[] {
  if (typeof node === 'string') {
    if (node !== other && node.length >= 4) found.push(node);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) plainTexts(value, (other as Record<string, unknown>)[key], found);
  }
  return found;
}
/** Every plain text a language uses, wherever it uses it. */
function allTexts(node: unknown, found = new Set<string>()): Set<string> {
  if (typeof node === 'string') found.add(node);
  else if (node && typeof node === 'object') for (const value of Object.values(node)) allTexts(value, found);
  return found;
}
const OWN = { tr: allTexts(tr), en: allTexts(en), de: allTexts(de) };
/**
 * For each interface language, the text of the others it must never show. Text the language itself uses
 * somewhere is left out: German and Turkish both say "Artikel", and that is not a leftover.
 */
const FOREIGN_UI: Readonly<Record<Locale, string[]>> = {
  tr: [...new Set([...plainTexts(en, tr), ...plainTexts(de, tr)])].filter((text) => !OWN.tr.has(text)),
  en: [...new Set([...plainTexts(tr, en), ...plainTexts(de, en)])].filter((text) => !OWN.en.has(text)),
  de: [...new Set([...plainTexts(tr, de), ...plainTexts(en, de)])].filter((text) => !OWN.de.has(text)),
};

/** Every record in every table, the way a backup would hold them. */
const dumpAll = (page: Page) =>
  readLibrary(page);

const byId = (rows: readonly unknown[]) => [...rows].sort((a, b) => String((a as { id: string }).id).localeCompare(String((b as { id: string }).id)));

async function open(page: Page, hash = '#/') {
  await page.goto(`./${hash}`);
  await page.reload();
  await expect(page.locator('h1')).toBeVisible();
}

async function seeded(page: Page, tables: Record<string, unknown[]> = LIBRARY) {
  await open(page);
  await writeTables(page, tables);
}

/** Starts every page of the test in a language, as a returning learner who chose it. */
const inLocale = (page: Page, locale: Locale) => page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [LOCALE_KEY, locale]);

/** Each language is named in itself, so the same name finds it in every interface. */
/** The interface language radios in Settings. The learning-language row below has radios of its own, such as English. */
const languageRadio = (page: Page, name: string) => page.locator('fieldset:has(input[name="language"])').getByRole('radio', { name, exact: true });

/**
 * Interface text from another language: letters only another interface language has, or a label of a language
 * this one replaces. The learner's own words and the language names are left out.
 */
// German letters stay out of it: the letter keys show them in every interface. Turkish has no letters of its own to check.
const FOREIGN_LETTERS: Readonly<Record<Locale, string>> = { tr: '(?!)', en: '[çğıİşÇĞŞ]', de: '[çğıİşÇĞŞ]' };
async function foreignLeft(page: Page, locale: Locale): Promise<string[]> {
  return page.evaluate(
    ({ data, ui, letters }) => {
      const strip = (text: string) => data.reduce((rest, item) => rest.split(item).join(' '), text).replace(/\s+/g, ' ').trim();
      const found: string[] = [];
      const check = (raw: string, where: string) => {
        const text = strip(raw);
        if (text && (new RegExp(letters, 'u').test(text) || ui.includes(text))) found.push(`${where}: ${raw}`);
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement!;
        if (!parent.closest('script, style')) check((node as Text).data, parent.tagName.toLowerCase());
      }
      const attributes = ['aria-label', 'title', 'placeholder', 'alt', 'aria-valuetext', 'aria-roledescription'];
      for (const el of document.querySelectorAll(attributes.map((name) => `[${name}]`).join(','))) {
        for (const name of attributes) {
          const value = el.getAttribute(name);
          if (value) check(value, `${el.tagName.toLowerCase()}[${name}]`);
        }
      }
      check(document.title, 'title');
      return found;
    },
    { data: DATA, ui: FOREIGN_UI[locale], letters: FOREIGN_LETTERS[locale] },
  );
}

/** A segmented choice by its text. The learning-language row also says English or Deutsch, so it is left out. */
const pick = (page: Page, name: string) => page.locator('.segmented label:not([data-testid="workspace-switcher"] label)').filter({ hasText: new RegExp(`^${name}$`) }).click();

test.describe('choosing the interface language', () => {
  test('English is the default for a learner who never chose', { tag: '@smoke' }, async ({ page }) => {
    await seeded(page);
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(en.documentTitle);
    await expect(page.getByRole('navigation', { name: en.mainNav }).getByRole('link', { name: en.nav.home })).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), LOCALE_KEY)).toBeNull();
    await open(page, '#/settings');
    // Interface language, learning language, daily goal, theme.
    await expect(page.getByRole('main').getByRole('radio')).toHaveCount(3 + 3 + 3 + 3);
    await expect(languageRadio(page, 'English')).toBeChecked();
    await expect(languageRadio(page, 'Türkçe')).not.toBeChecked();
    await expect(languageRadio(page, 'Deutsch')).not.toBeChecked();
  });

  for (const saved of ['tr', 'de'] as const) {
    test(`a learner who chose ${LOCALE_NAMES[saved]} keeps it`, async ({ page }) => {
      await inLocale(page, saved);
      await open(page, '#/settings');
      await expect(page.locator('html')).toHaveAttribute('lang', HTML_LANG[saved]);
      await expect(page).toHaveTitle(STRINGS[saved].documentTitle);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(STRINGS[saved].settings.title);
      await expect(languageRadio(page, LOCALE_NAMES[saved])).toBeChecked();
    });
  }

  for (const unknown of ['fr', 'TR', 'de-DE', '']) {
    test(`an unknown saved value "${unknown}" reads as English`, async ({ page }) => {
      await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [LOCALE_KEY, unknown]);
      await open(page, '#/settings');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.settings.title);
      await expect(languageRadio(page, 'English')).toBeChecked();
    });
  }

  test('English → Türkçe → Deutsch → English, each at once and each kept after a reload', { tag: '@smoke' }, async ({ page }) => {
    await open(page, '#/settings');
    for (const locale of ['tr', 'de', 'en'] as const) {
      const strings = STRINGS[locale];
      await pick(page, LOCALE_NAMES[locale]);
      // No reload: the screen, the menu and the document all follow straight away.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(strings.settings.title);
      await expect(page.getByRole('navigation', { name: strings.mainNav }).getByRole('link', { name: strings.nav.home })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', HTML_LANG[locale]);
      await expect(page).toHaveTitle(strings.documentTitle);
      await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', strings.documentDescription);
      await expect(languageRadio(page, LOCALE_NAMES[locale])).toBeChecked();
      expect(await page.evaluate((key) => localStorage.getItem(key), LOCALE_KEY)).toBe(locale);

      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(strings.settings.title);
      await expect(page.locator('html')).toHaveAttribute('lang', HTML_LANG[locale]);
      await expect(page).toHaveTitle(strings.documentTitle);
      await expect(languageRadio(page, LOCALE_NAMES[locale])).toBeChecked();
    }
  });

  test('a saved German choice is on the page before the app starts', async ({ page }) => {
    await inLocale(page, 'de');
    // What the boot script set, read before any module of the app has run.
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => ((window as unknown as { bootLang: string }).bootLang = document.documentElement.lang)));
    await open(page);
    expect(await page.evaluate(() => (window as unknown as { bootLang: string }).bootLang)).toBe('de');
    await expect(page.getByRole('navigation', { name: de.mainNav }).getByRole('link', { name: de.nav.home })).toBeVisible();
  });

  test('the choice works from the keyboard, keeps focus, and names each language in its own language', async ({ page, browserName, isMobile }) => {
    test.skip(browserName === 'webkit' || isMobile, 'Arrow keys move between radios on desktop Chromium');
    await open(page, '#/settings');
    const radios = { tr: languageRadio(page, 'Türkçe'), en: languageRadio(page, 'English'), de: languageRadio(page, 'Deutsch') };
    for (const locale of ['tr', 'en', 'de'] as const) await expect(page.locator('fieldset:has(input[name="language"]) label', { has: page.getByRole('radio', { name: LOCALE_NAMES[locale], exact: true }) }).locator('span')).toHaveAttribute('lang', HTML_LANG[locale]);
    await radios.en.focus();
    // Right to German, then around to Turkish, as radio groups wrap, and back to English.
    for (const locale of ['de', 'tr', 'en'] as const) {
      await page.keyboard.press('ArrowRight');
      await expect(radios[locale]).toBeChecked();
      await expect(radios[locale]).toBeFocused();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(STRINGS[locale].settings.title);
    }
    await page.keyboard.press('ArrowLeft');
    await expect(radios.tr).toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(tr.settings.title);
  });

  test('switching keeps the screen as it is: the same elements, the scroll position and the focus', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 420 });
    await open(page, '#/settings');
    const radio = languageRadio(page, 'Türkçe');
    await page.evaluate(() => window.scrollTo(0, 24));
    await page.evaluate(() => {
      // Marks on the live elements: a remount would replace them with fresh ones.
      (document.querySelector('main') as HTMLElement & { probe?: number }).probe = 1;
      (document.querySelector('input[name=language][value=tr]') as HTMLElement & { probe?: number }).probe = 1;
    });
    const scrollBefore = await page.evaluate(() => window.scrollY);
    for (const [name, locale] of [['Türkçe', 'tr'], ['Deutsch', 'de'], ['English', 'en']] as const) {
      await languageRadio(page, name).focus();
      await page.keyboard.press('Space');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(STRINGS[locale].settings.title);
      await expect(languageRadio(page, name)).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
    }
    expect(await page.evaluate(() => [(document.querySelector('main') as HTMLElement & { probe?: number }).probe, (document.querySelector('input[name=language][value=tr]') as HTMLElement & { probe?: number }).probe])).toEqual([1, 1]);
    await expect(radio).not.toBeChecked();
  });

  test('a status message in the old language does not stay behind', async ({ page }) => {
    await open(page, '#/settings');
    await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
    await expect(page.getByRole('status').filter({ hasText: en.restore.rejected })).toBeVisible();
    await pick(page, 'Deutsch');
    await expect(page.getByText(en.restore.rejected)).toHaveCount(0);
  });
});

test.describe('learning data stays as it is', () => {
  test('switching between all three changes nothing stored, and Turkish meanings show unchanged', async ({ page }) => {
    await seeded(page);
    await open(page, '#/settings');
    const before = await dumpAll(page);
    for (const locale of LOCALES) {
      await pick(page, LOCALE_NAMES[locale]);
      await open(page, '#/dictionary/tuer');
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Tür');
      await expect(page.getByRole('main').locator('.row-title:not([lang])').filter({ hasText: 'kapı' })).toBeVisible();
      await open(page, '#/collections/g1');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Şarkılar');
      await expect(page.getByRole('main').locator('[lang="de"]').filter({ hasText: 'Apfel' }).first()).toBeVisible();
      await open(page, '#/settings');
    }
    await pick(page, 'Deutsch');
    await pick(page, 'English');
    await pick(page, 'Türkçe');
    expect(await dumpAll(page)).toEqual(before);
  });

  for (const locale of LOCALES) {
    const strings = STRINGS[locale];

    test(`Smart Review in ${locale} schedules exactly as before and keeps what was typed`, async ({ page }) => {
      await inLocale(page, locale);
      const later = Date.now() + 30 * DAY;
      await seeded(page, { words: [WORDS[2]!], cards: [card('haus', 'to_meaning', Date.now() - DAY), card('haus', 'to_word', later), card('haus', 'article', later)] });
      await open(page, '#/review');
      await expect(page.getByTestId('practice-question')).toContainText('Haus');
      await page.getByLabel(strings.practice.answerLabel).fill('ev');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('practice-feedback')).toContainText(strings.practice.correct);
      const { reviewLogs, cards, words } = await dumpAll(page);
      expect(reviewLogs).toEqual([expect.objectContaining({ mode: 'scheduled', wordId: 'haus', track: 'to_meaning', result: 'correct', grade: 'good' })]);
      const reviewed = (cards as { track: string; fsrs: { lastReviewAt: number; dueAt: number } }[]).find((c) => c.track === 'to_meaning')!;
      expect(reviewed.fsrs.lastReviewAt).toBeGreaterThan(PAST);
      expect(reviewed.fsrs.dueAt).toBeGreaterThan(Date.now());
      expect(words).toEqual([WORDS[2]]);
    });

    test(`Free Practice in ${locale} marks answers by the same rules and records history only`, async ({ page }) => {
      await inLocale(page, locale);
      await seeded(page, { words: [WORDS[0]!] });
      await open(page, '#/practice');
      await pick(page, strings.practice.studies.typed);
      await pick(page, strings.lang.de.directions.to_meaning);
      await page.getByRole('button', { name: strings.practice.start, exact: true }).click();
      await page.getByLabel(strings.practice.answerLabel).fill('Elma');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('practice-feedback')).toContainText(strings.practice.correct);
      const { reviewLogs, cards } = await dumpAll(page);
      expect(cards).toEqual([]);
      expect(reviewLogs).toEqual([expect.objectContaining({ mode: 'practice', result: 'correct' })]);
    });
  }

  test('a backup made in any language restores in any other, under the same file name', async ({ page }) => {
    await seeded(page, withIdsIn(LIBRARY));
    await open(page, '#/settings');
    const save = async (button: string) => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
      return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
    };
    const files = {} as Record<Locale, { name: string; text: string }>;
    for (const locale of ['tr', 'en', 'de'] as const) {
      await pick(page, LOCALE_NAMES[locale]);
      files[locale] = await save(STRINGS[locale].settings.download);
      expect(files[locale].name).toMatch(/^vosli-backup-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/);
    }
    const tables = (text: string) => {
      const { exportedAt: _, tables } = JSON.parse(text) as { exportedAt: number; tables: Record<string, unknown[]> };
      return { ...tables, meta: tables.meta!.filter((row) => (row as { key: string }).key !== 'lastBackupAt') };
    };
    for (const locale of ['en', 'de'] as const) {
      expect(tables(files[locale].text)).toEqual(tables(files.tr.text));
      expect(Object.keys(JSON.parse(files[locale].text))).toEqual(Object.keys(JSON.parse(files.tr.text)));
    }

    // Each file restored with another interface: Turkish in German, German in English, English in Turkish. The names are
    // those of earlier versions, which a restore accepts like any other.
    const EARLIER = { tr: 'vosli-yedek-2026-11-25-10-30.json', en: 'vosli-backup-2026-11-25-10-30.json', de: 'vosli-sicherung-2026-11-25-10-30.json' };
    for (const [file, locale] of [['tr', 'de'], ['de', 'en'], ['en', 'tr']] as const) {
      const strings = STRINGS[locale];
      await pick(page, LOCALE_NAMES[locale]);
      await writeTables(page, { words: [word(`extra-${file}`, `Extra${file}`, null, ['fazla'])] });
      await page.locator('input[type=file]').setInputFiles({ name: EARLIER[file], mimeType: 'application/json', buffer: Buffer.from(files[file].text) });
      const [safety] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog', { name: strings.restore.title }).getByRole('button', { name: strings.restore.confirm }).click()]);
      expect(safety.suggestedFilename()).toMatch(/^vosli-backup-before-restore-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/);
      // A restore starts the app over on Home, with the notice there; the next file is chosen in Settings again.
      await expect(page.getByRole('status').filter({ hasText: strings.restore.done })).toBeVisible();
      expect(new URL(page.url()).hash).toBe('#/');
      expect(byId((await dumpAll(page)).words!)).toEqual(byId(withIds(WORDS)));
      await open(page, '#/settings');
    }
  });
});

test.describe('Reset all data keeps the interface language', () => {
  for (const locale of ['tr', 'en', 'de'] as const) {
    test(`${LOCALE_NAMES[locale]} before, ${LOCALE_NAMES[locale]} after, with everything else gone`, async ({ page }) => {
      const strings = STRINGS[locale];
      await inLocale(page, locale);
      await seeded(page);
      await page.evaluate(() => localStorage.setItem('vosli.theme', 'dark'));
      await open(page, '#/settings');
      await page.getByRole('button', { name: strings.settings.reset }).click();
      const dialog = page.getByRole('dialog', { name: strings.settings.resetTitle });
      await expect(dialog).toContainText(strings.settings.resetBody);
      await dialog.getByRole('button', { name: strings.settings.resetConfirm }).click();

      await expect(page.locator('.today-support')).toHaveText(strings.home.workspace(0));
      await expect(page.getByRole('status').filter({ hasText: strings.settings.resetDone })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', HTML_LANG[locale]);
      await expect(page).toHaveTitle(strings.documentTitle);
      const stored = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('vosli.')));
      expect(stored).toEqual(['vosli.locale']);
      expect(await page.evaluate((key) => localStorage.getItem(key), LOCALE_KEY)).toBe(locale);
      const { words, cards, reviewLogs, collections } = await dumpAll(page);
      expect([words, cards, reviewLogs, collections]).toEqual([[], [], [], []]);
    });
  }

  test('an invalid saved value is cleared like any other setting, and the fresh start is in English', async ({ page }) => {
    await page.addInitScript(([key]) => {
      if (!sessionStorage.getItem('seeded')) localStorage.setItem(key!, 'klingon');
      sessionStorage.setItem('seeded', '1');
    }, [LOCALE_KEY]);
    await seeded(page);
    await open(page, '#/settings');
    await page.getByRole('button', { name: en.settings.reset }).click();
    await page.getByRole('dialog', { name: en.settings.resetTitle }).getByRole('button', { name: en.settings.resetConfirm }).click();
    await expect(page.getByRole('status').filter({ hasText: en.settings.resetDone })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('vosli.')))).toEqual([]);
  });
});

for (const locale of LOCALES) {
  const strings = STRINGS[locale];
  const left = (page: Page) => foreignLeft(page, locale);

  test.describe(`no other interface language's text in ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await inLocale(page, locale);
      await seeded(page);
    });

    test('on every screen', async ({ page }) => {
      for (const route of ['#/', '#/dictionary', '#/dictionary/apfel', '#/dictionary/apfel/edit', '#/dictionary/new', '#/collections', '#/collections/g1', '#/practice', '#/review', '#/import', '#/settings', '#/settings/sources']) {
        await open(page, route);
        expect(await left(page), route).toEqual([]);
      }
    });

    test('in confirmation dialogs', async ({ page }) => {
      await open(page, '#/settings');
      await page.getByRole('button', { name: strings.settings.reset }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await left(page)).toEqual([]);
      await page.getByRole('dialog').getByRole('button', { name: strings.common.cancel }).click();
      await open(page, '#/dictionary/apfel');
      await page.getByRole('button', { name: strings.dictionary.deleteWord }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      // The word stands in the question as the learner saved it.
      await expect(dialog.getByRole('heading')).toHaveText(strings.dictionary.deleteTitle('der Apfel'));
      expect(await left(page)).toEqual([]);
    });

    test('in every study mode', async ({ page }) => {
      await open(page, '#/practice');
      for (const study of Object.values(strings.practice.studies)) {
        await pick(page, study);
        if (study === strings.practice.studies.listen) await expect(page.getByTestId('practice-coverage').or(page.getByTestId('practice-blocked'))).toBeVisible();
        expect(await left(page), study).toEqual([]);
      }
    });

    test('while typing answers, and in their feedback', async ({ page }) => {
      await open(page, '#/practice');
      await pick(page, strings.practice.studies.typed);
      await page.getByRole('button', { name: strings.practice.start, exact: true }).click();
      await expect(page.getByTestId('practice-question')).toBeVisible();
      expect(await left(page)).toEqual([]);
      await page.getByLabel(strings.practice.answerLabel).fill('xyz');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('practice-feedback')).toBeVisible();
      expect(await left(page)).toEqual([]);
      // Labels are read in the interface language, the learner's words in their own.
      for (const note of await page.getByTestId('practice-feedback').locator('.feedback-note').all()) {
        const lang = await note.getAttribute('lang');
        if (lang === 'tr') expect(await note.textContent()).not.toContain(`${strings.practice.meaning}:`);
      }
    });

    test('in a Test and its results', async ({ page }) => {
      await open(page, '#/practice');
      await pick(page, strings.practice.studies.test);
      await page.getByRole('button', { name: strings.practice.test.start }).click();
      await expect(page.getByTestId('test-option').first()).toBeVisible();
      expect(await left(page)).toEqual([]);
      await page.getByTestId('test-option').first().click();
      await page.getByRole('button', { name: strings.practice.test.submit }).click();
      await expect(page.getByRole('button', { name: strings.practice.test.next }).or(page.getByRole('button', { name: strings.practice.test.results }))).toBeVisible();
      expect(await left(page)).toEqual([]);
    });

    test('on flashcards', async ({ page }) => {
      await open(page, '#/practice');
      await pick(page, strings.practice.studies.cards);
      await page.getByRole('button', { name: strings.practice.startCards }).click();
      await expect(page.getByRole('button', { name: strings.practice.cards.next })).toBeVisible();
      expect(await left(page)).toEqual([]);
    });

    test('in Smart Review', async ({ page }) => {
      await open(page, '#/review');
      await expect(page.getByTestId('practice-question')).toBeVisible();
      expect(await left(page)).toEqual([]);
      await meetNewWords(page);
      expect(await left(page)).toEqual([]);
      await page.getByLabel(strings.practice.answerLabel).fill('xyz');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('practice-feedback')).toBeVisible();
      expect(await left(page)).toEqual([]);
    });

    test('while checking pasted words', async ({ page }) => {
      await open(page, '#/import');
      await page.getByLabel(strings.import.pasteLabel).fill('der Apfel - elma\nder Ball - top\nHaus - ev');
      await page.getByRole('button', { name: strings.import.next }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(strings.import.reviewTitle);
      expect(await left(page)).toEqual([]);
    });
  });

  test.describe(`PDF import in ${locale}`, () => {
    const ROWS: readonly VocabRow[] = [['Apfel', 'der', 'elma'], ['Birne', 'die', 'armut'], ['essen', '-', 'yemek yemek'], ['Straße', 'die', 'cadde, yol']];
    const file = () => ({ name: 'ders-1.pdf', mimeType: 'application/pdf', buffer: Buffer.from(buildPdf([tablePage(ROWS, { heading: 'Lektion 1' })])) });

    test('imports a PDF as written, and a second import of the same file adds nothing', async ({ page }) => {
      await inLocale(page, locale);
      await open(page, '#/import');
      await page.locator('input[type=file]').setInputFiles(file());
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(strings.import.reviewTitle, { timeout: 30_000 });
      expect(await left(page)).toEqual([]);
      await page.locator('.review-commit .btn-primary').click();
      await page.getByRole('dialog').getByRole('button', { name: strings.common.save }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(strings.import.doneTitle);
      expect(await left(page)).toEqual([]);
      const first = await dumpAll(page);
      expect((first.words as { term: string; meanings: string[] }[]).map((w) => [w.term, w.meanings])).toEqual(
        expect.arrayContaining([['Apfel', ['elma']], ['Birne', ['armut']], ['essen', ['yemek yemek']], ['Straße', ['cadde', 'yol']]]),
      );

      await open(page, '#/import');
      await page.locator('input[type=file]').setInputFiles(file());
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(strings.import.reviewTitle, { timeout: 30_000 });
      await expect(page.getByRole('main')).toContainText(strings.import.notices.reused);
      const again = await dumpAll(page);
      expect(again.words).toEqual(first.words);
      expect(again.sources).toEqual(first.sources);
    });
  });
}

test.describe('the answer help row in every language', () => {
  // Turkish "İpucu" with its icon is the widest single word here: it once overflowed the row by 2px.
  for (const locale of ['tr', 'en', 'de'] as const) {
    test(`stays inside the row at 320px with 200% text, icon and label whole, in ${locale}`, async ({ page }) => {
      const strings = STRINGS[locale];
      await page.setViewportSize({ width: 320, height: 640 });
      await inLocale(page, locale);
      await setTextSize(page, 32);
      await seeded(page, { words: [WORDS[0]!] });
      await open(page, '#/review');
      await meetNewWords(page);
      const hint = page.locator('.practice-hint');
      await expect(hint).toHaveText(strings.practice.hint);
      const fit = () =>
        page.locator('.practice-help').evaluate((row) => {
          const edge = row.getBoundingClientRect().right;
          return [...row.children].map((el) => ({ past: el.getBoundingClientRect().right - edge > 0.5, spills: el.scrollWidth > el.clientWidth + 1 }));
        });
      expect(await fit()).toEqual([{ past: false, spills: false }, { past: false, spills: false }]);
      expect((await hint.locator('svg').boundingBox())!.width).toBe(40);
      expect((await hint.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    });
  }
});

for (const locale of LOCALES) {
  const strings = STRINGS[locale];

  test.describe(`layout and accessibility in ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await inLocale(page, locale);
    });

    const ROUTES = ['#/', '#/dictionary', '#/dictionary/apfel', '#/collections', '#/collections/g1', '#/practice', '#/review', '#/import', '#/settings', '#/settings/sources'];

    test('nothing overflows at any size', async ({ page }) => {
      test.slow();
      await seeded(page);
      const check = (where: string) => atEachSize(page, [[320, 640], [320, 640, 32], [390, 640, 32], [1280, 640]], async (size) => expect.soft(await overflowing(page), `${where} at ${size}`).toEqual([]));
      for (const route of ROUTES) {
        await open(page, route);
        if (route === '#/review') await expect(page.getByTestId('practice-question')).toBeVisible();
        await check(route);
      }
      await open(page, '#/settings');
      await page.getByRole('button', { name: strings.settings.reset }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check('the reset dialog');
      await open(page, '#/practice');
      for (const study of Object.values(strings.practice.studies)) {
        await pick(page, study);
        await check(study);
      }
      await pick(page, strings.practice.studies.test);
      await page.getByRole('button', { name: strings.practice.test.start }).click();
      await page.getByTestId('test-option').first().click();
      await check('a test question');
    });

    test('menu labels stay on one line at 320px', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await open(page);
      const heights = await page.locator('.nav-link span').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      expect(Math.max(...heights)).toBeLessThan(20);
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`no detectable accessibility problems in ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await seeded(page);
        for (const route of ROUTES) {
          await open(page, route);
          expect(await accessibilityProblems(page), route).toEqual([]);
        }
      });
    }
  });
}
