import type { Page } from '@playwright/test';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { t } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { uuid } from '../tests/support/ids';
import { expect, meetNewWords, test } from './fixtures';
import { readTable, wordRecord, writeTables } from './library';
import { accessibilityProblems, sidewaysScroll } from './layout';

/** The Other workspace: words of any language, the same screens, and nothing that belongs to one language. */

type Language = 'de' | 'en' | 'other';
const word = (id: string, term: string, meaning: string, language: Language = 'other', article: string | null = null) => wordRecord(uuid(id), term, article, meaning, { language });
const LONG = 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz';
const WORDS = [word('ar', 'كِتَاب', 'kitap'), word('ja', 'ありがとう。', 'teşekkürler'), word('hi', 'नमस्ते', 'merhaba'), word('fa', 'می‌خواهم', 'istiyorum'), word('fr', 'été', 'yaz'), word('long', LONG, 'مجموعة طويلة من الكلمات العربية لاختبار الالتفاف')];

async function inOther(page: Page, hash: string, words: unknown[] = WORDS, locale?: string) {
  await page.goto('./#/');
  await expect(page.locator('h1')).toBeVisible();
  if (locale) await page.evaluate((chosen) => localStorage.setItem('vosli.locale', chosen), locale);
  await writeTables(page, { words, meta: [{ key: 'learningLanguage', value: 'other' }] });
  await page.goto(`./${hash}`);
  await page.reload();
  await expect(page.locator('h1')).toBeAttached();
}
const field = (page: Page) => page.getByLabel(t.practice.answerLabel);
const overflow = (page: Page) => sidewaysScroll(page);
/** Every request for a dictionary or a recording, from now on. */
const languageFiles = (page: Page) => {
  const seen: string[] = [];
  page.on('request', (request) => /\/(dictionary|pronunciation)\/|wikimedia/u.test(request.url()) && seen.push(request.url()));
  return seen;
};
const pickStudy = (page: Page, name: string) => page.locator('.segmented label').filter({ hasText: new RegExp(`^${name}$`, 'u') }).click();

test.describe('first start', () => {
  test.use({ existingLearner: false });

  test('offers exactly three languages, and Other begins with Import and asks nothing more', async ({ page }) => {
    await page.goto('./#/');
    const dialog = page.getByRole('dialog');
    const choices = dialog.getByRole('group', { name: t.welcome.learning }).getByRole('radio');
    await expect(choices).toHaveCount(3);
    await dialog.getByRole('radio', { name: t.lang.other.name, exact: true }).check({ force: true });
    await page.getByTestId('welcome-continue').click();
    await page.getByTestId('welcome-continue').click();
    await page.getByTestId('welcome-continue').click();
    const buttons = dialog.locator('.welcome-step-active .welcome-actions button');
    await expect(buttons).toHaveText([t.welcome.importTitle, t.welcome.scratchTitle]);
    await expect(buttons.first()).toHaveClass(/btn-primary/);
    await buttons.last().click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('home-workspace')).toHaveText(t.home.workspace(0));
    await expect(page.getByText(t.starter.homeOffer)).toHaveCount(0);
    expect((await readTable(page, 'meta')).find((row) => row.key === 'learningLanguage')?.value).toBe('other');
  });
});

test('Settings switches among three workspaces that share nothing', async ({ page }) => {
  await inOther(page, '#/settings', [word('o', 'Hand', 'el'), word('o2', 'mano', 'el'), word('d', 'Hand', 'el', 'de', 'die'), word('e', 'Hand', 'el', 'en'), word('e2', 'arm', 'kol', 'en'), word('e3', 'leg', 'bacak', 'en')]);
  const switcher = page.getByTestId('workspace-switcher');
  await expect(switcher.getByRole('radio')).toHaveCount(3);
  // Nothing of one language is left in Settings: no article colors.
  await expect(page.getByTestId('article-colors')).toHaveCount(0);
  for (const [language, count] of [['de', 1], ['en', 3], ['other', 2]] as const) {
    await page.goto('./#/settings');
    await switcher.getByRole('radio', { name: t.lang[language].name, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading')).toHaveText(t.lang[language].switchTitle);
    await expect(dialog).toContainText(t.workspace.switchKeeps);
    await dialog.getByRole('button', { name: t.workspace.switch }).click();
    await expect(page.getByTestId('home-workspace')).toHaveText(t.home.workspace(count));
  }
});

test('no dictionary, recording or offer of one is met anywhere', async ({ page }) => {
  await inOther(page, '#/');
  const files = languageFiles(page);
  await page.reload();
  await expect(page.getByTestId('home-workspace')).toHaveText(t.home.workspace(WORDS.length));
  // Longer than Home waits before reading a dictionary ahead.
  await page.waitForTimeout(2500);
  for (const hash of ['#/dictionary', '#/dictionary/ar', '#/dictionary/new', '#/collections', '#/import', '#/review', '#/practice', '#/settings', '#/settings/sources']) {
    await page.goto(`./${hash}`);
    await expect(page.locator('h1')).toBeAttached();
    await expect(page.getByTestId('speaker')).toHaveCount(0);
  }
  await page.goto('./#/practice');
  await expect(page.locator('.segmented').first().locator('label')).toHaveText([t.practice.studies.typed, t.practice.studies.cards, t.practice.studies.test]);
  await expect(page.getByText(t.practice.modes.article, { exact: true })).toHaveCount(0);
  expect(files).toEqual([]);
});

test('a word of any script is typed, saved and shown in its own direction, with no warning', async ({ page }) => {
  await inOther(page, '#/dictionary/new', []);
  const term = page.getByRole('textbox', { name: t.lang.other.word, exact: true });
  await expect(term).toHaveAttribute('dir', 'auto');
  await expect(term).toHaveAttribute('lang', '');
  await expect(page.getByRole('group', { name: t.wordForm.letters })).toHaveCount(0);
  await expect(page.getByRole('group', { name: t.wordForm.article })).toHaveCount(0);
  await term.fill('\u200fكِتَاب');
  expect(await term.evaluate((input) => getComputedStyle(input).direction)).toBe('rtl');
  await page.getByRole('textbox', { name: t.lang.other.meaning, exact: true }).fill('kitap、本');
  await page.getByRole('button', { name: t.common.save }).click();
  const title = page.locator('h1');
  await expect(title).toHaveText('كِتَاب');
  await expect(title).toHaveAttribute('dir', 'auto');
  expect((await readTable(page, 'words'))[0]).toMatchObject({ language: 'other', term: 'كِتَاب', article: null, meanings: ['kitap', '本'] });
  await expect(page.locator('html')).not.toHaveAttribute('dir', 'rtl');
});

test('a pasted list in several scripts is reviewed and saved', async ({ page }) => {
  await inOther(page, '#/import', []);
  await expect(page.locator('#import-text')).toHaveAttribute('placeholder', t.lang.other.pastePlaceholder);
  await page.locator('#import-text').fill('水：su\nكتاب، kitap\ndie Mano - el\nनमस्ते = merhaba');
  await page.getByRole('button', { name: t.import.next }).click();
  await expect(page.getByTestId('review-row')).toHaveCount(4);
  await expect(page.getByTestId('review-row').locator('.row-title')).toHaveText(['水', 'كتاب', 'die Mano', 'नमस्ते']);
  await expect(page.getByTestId('row-check')).toHaveCount(0);
  await page.getByRole('button', { name: t.import.commit(4) }).click();
  await page.getByRole('dialog').locator('.btn-primary').click();
  await expect.poll(async () => (await readTable(page, 'words')).length).toBe(4);
  expect((await readTable(page, 'words')).every((row) => row.language === 'other' && row.article === null)).toBe(true);
});

test('typing sets punctuation aside and offers no letters', async ({ page }) => {
  await inOther(page, '#/practice', [word('ja', 'ありがとう。', 'teşekkürler')]);
  await page.locator('.segmented label').filter({ hasText: t.lang.other.directions.to_word }).click();
  await page.getByRole('button', { name: t.practice.start, exact: true }).click();
  await expect(field(page)).toHaveAttribute('dir', 'auto');
  await expect(page.getByRole('group', { name: t.practice.letters })).toHaveCount(0);
  await field(page).fill('ありがとう');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
});

test('Smart Review asks, grades and schedules a word like any other', async ({ page }) => {
  await inOther(page, '#/review', [word('fr', 'été', 'yaz')]);
  await meetNewWords(page);
  await field(page).waitFor();
  const asksWord = (await page.getByTestId('practice-question').textContent()) === 'yaz';
  await field(page).fill(asksWord ? 'ÉTÉ' : 'YAZ');
  await page.keyboard.press('Enter');
  await expect(page.locator('.feedback-correct')).toBeVisible();
  await expect.poll(async () => (await readTable(page, 'reviewLogs')).length).toBe(1);
  expect(await readTable(page, 'cards')).toHaveLength(1);
});

test('cards and Test work in any script', async ({ page }) => {
  await inOther(page, '#/practice');
  await pickStudy(page, t.practice.studies.cards);
  await page.getByRole('button', { name: t.practice.startCards }).click();
  await expect(page.getByTestId('card-front')).toHaveAttribute('dir', 'auto');
  await page.getByRole('button', { name: t.common.close }).click();
  await page.goto('./#/practice');
  await page.reload();
  await pickStudy(page, t.practice.studies.test);
  await page.getByRole('button', { name: t.practice.test.start }).click();
  await expect(page.getByTestId('test-option')).toHaveCount(4);
});

test('works offline', async ({ page, context }) => {
  await inOther(page, '#/dictionary');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.list .row-title')).toHaveCount(WORDS.length);
  await page.goto('./#/dictionary/new');
  await page.getByRole('textbox', { name: t.lang.other.word, exact: true }).fill('mano');
  await page.getByRole('textbox', { name: t.lang.other.meaning, exact: true }).fill('el');
  await page.getByRole('button', { name: t.common.save }).click();
  await expect(page.locator('h1')).toHaveText('mano');
});

test('the empty Dictionary has the fox and its book, and letters of no language', async ({ page }) => {
  await inOther(page, '#/dictionary', []);
  await expect(page.locator('.empty-fox')).toHaveCount(1);
  await expect(page.locator('.empty-fox-letter')).toHaveCount(0);
});

test('right-to-left words start their rows where the others do', async ({ page }) => {
  await inOther(page, '#/dictionary');
  const starts = await page.locator('.list .row-title').evaluateAll((rows) =>
    rows.map((row) => {
      const range = document.createRange();
      range.selectNodeContents(row);
      return Math.round(range.getBoundingClientRect().left);
    }),
  );
  expect(Math.max(...starts) - Math.min(...starts)).toBeLessThanOrEqual(2);
});

for (const [locale, strings] of [['en', en], ['tr', tr], ['de', de]] as const) {
  test(`fits a 320 px screen, large text and both themes, in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await inOther(page, '#/settings', WORDS, locale);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const hash of ['#/settings', '#/', '#/dictionary', '#/dictionary/long', '#/dictionary/ar/edit', '#/practice']) {
        await page.goto(`./${hash}`);
        await expect(page.locator('h1')).toBeAttached();
        expect(await overflow(page), `${hash} ${scheme}`).toBeLessThanOrEqual(0);
        expect(await accessibilityProblems(page, { within: 'main' }), `${hash} ${scheme}`).toEqual([]);
      }
    }
    await page.goto('./#/settings');
    const option = page.getByTestId('workspace-switcher').locator('label');
    await expect(option).toHaveText([strings.lang.de.name, strings.lang.en.name, strings.lang.other.name]);
    for (const size of ['100%', '200%']) {
      await page.evaluate((value) => (document.documentElement.style.fontSize = value), size);
      expect(await overflow(page), size).toBeLessThanOrEqual(0);
      const boxes = await option.evaluateAll((labels) => labels.map((label) => ({ height: label.getBoundingClientRect().height, clipped: label.scrollWidth - label.clientWidth })));
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.clipped, size).toBeLessThanOrEqual(1);
      }
    }
  });
}

test('a backup says how many words it has in Other, and brings them back', async ({ page }) => {
  await inOther(page, '#/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t.settings.download }).click()]);
  const path = await download.path();
  await writeTables(page, { words: [word('extra', 'mano', 'el')] });
  await page.locator('input[type="file"]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: await (await import('node:fs/promises')).readFile(path) });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('row', { name: new RegExp(t.restore.words.other, 'u') }).getByRole('cell')).toHaveText([String(WORDS.length + 1), String(WORDS.length)]);
  await expect(dialog.getByTestId('restore-continue')).toHaveText(t.lang.other.continueIn);
  await dialog.getByRole('button', { name: t.restore.confirm }).click();
  await expect(page.getByTestId('home-workspace')).toHaveText(t.home.workspace(WORDS.length));
  expect((await readTable(page, 'words')).map((row) => row.term).sort()).toEqual(WORDS.map((row) => row.term).sort());
});

for (const language of ['de', 'en', 'other'] as const) {
  test(`an import with nothing to count yet shows no empty details button (${language})`, async ({ page }) => {
    await inOther(page, '#/import', []);
    await writeTables(page, { meta: [{ key: 'learningLanguage', value: language }] });
    await page.reload();
    // Only a word without a meaning: nothing new, saved, repeated or excluded.
    await page.locator('#import-text').fill('a -');
    await page.getByRole('button', { name: t.import.next }).click();
    await expect(page.getByTestId('review-row')).toHaveCount(1);
    const info = page.getByRole('button', { name: t.import.infoLabel });
    await expect(info).toHaveCount(0);
    await expect(page.locator('#import-info')).toHaveCount(0);
    // No panel anywhere on the screen is there without words in it.
    expect(await page.locator('.popover-panel, .badge, .popover-line, .form-hint, .status-error').evaluateAll((all) => all.filter((node) => !node.textContent?.trim()).length)).toBe(0);

    // Once the row can be counted, the details are back and say so.
    await page.getByTestId('review-row').getByRole('textbox', { name: t.lang[language].meaning, exact: true }).fill('bir');
    await info.click();
    await expect(page.getByTestId('review-tally')).toHaveText(t.import.tallies.new(1));
  });
}
