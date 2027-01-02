import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readLibrary, readTable, withIdsIn, wordRecord, writeTables } from './library';
import { accessibilityProblems, setTextSize } from './layout';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { t } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { uuid } from '../tests/support/ids';

/** Restoring a backup: what the learner sees before anything changes, and that a restore replaces everything. */

const EXPORTED_AT = Date.UTC(2026, 10, 1, 12);
const word = (id: string, term: string, article: string | null, meaning: string, language?: 'de' | 'en') => wordRecord(id, term, article, meaning, language ? { language } : {});
const tables = (overrides: Record<string, Record<string, unknown>[]>) => ({ words: [], cards: [], reviewLogs: [], collections: [], collectionMembers: [], sources: [], importRows: [], meta: [], ...withIdsIn(overrides) });
const file = (backup: unknown, name = 'vosli-backup.json') => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });

/** Three English words and nothing German, as a later version that can study English would save it. */
const englishOnly = {
  app: 'vosli',
  backupVersion: 1,
  schemaVersion: 1,
  exportedAt: EXPORTED_AT,
  tables: tables({
    words: [word('en-apple', 'apple', null, 'elma', 'en'), word('en-pear', 'pear', null, 'armut', 'en'), word('en-also', 'also', null, 'ayrıca', 'en')],
    collections: [{ id: 'g-en', language: 'en', kind: 'custom', name: 'Fruit', position: 0, sourceId: null, createdAt: 1 }],
    meta: [
      { key: 'learningLanguage', value: 'en' },
      { key: 'onboarding', value: { via: 'welcome', at: 5 } },
    ],
  }),
};

/** Two German words, from a learner who never finished the first start. */
const german = {
  app: 'vosli',
  backupVersion: 1,
  schemaVersion: 1,
  exportedAt: EXPORTED_AT,
  tables: tables({ words: [word('w-hund', 'Hund', 'der', 'köpek', 'de'), word('w-katze', 'Katze', 'die', 'kedi', 'de')], meta: [{ key: 'learningLanguage', value: 'de' }] }),
};

const metaValue = async (page: Page, key: string) => (await readTable(page, 'meta')).find((row) => row.key === key)?.value;

/** Five German words on the device, with the German workspace open. */
async function seeded(page: Page) {
  await page.goto('./#/settings');
  await expect(page.locator('h1')).toHaveText(t.settings.title);
  const words = [word('d1', 'Apfel', 'der', 'elma'), word('d2', 'Birne', 'die', 'armut'), word('d3', 'Haus', 'das', 'ev'), word('d4', 'gehen', null, 'gitmek'), word('d5', 'schön', null, 'güzel')];
  await writeTables(page, { words: words });
  await page.reload();
  await expect(page.locator('h1')).toHaveText(t.settings.title);
}

const choose = (page: Page, backup: unknown) => page.locator('input[type=file]').setInputFiles(file(backup));
const dialog = (page: Page) => page.getByRole('dialog', { name: t.restore.title });
const rows = (page: Page) => dialog(page).getByTestId('restore-compare').locator('tbody tr');

test('compares the device with the backup, names a language that would be emptied, and cancelling changes nothing', async ({ page }) => {
  await seeded(page);
  await choose(page, englishOnly);
  await expect(dialog(page)).toBeVisible();
  await expect(rows(page)).toHaveText([
    `${t.restore.words.de}50`,
    `${t.restore.words.en}03`,
    `${t.restore.collections}01`,
    `${t.restore.logs}00`,
  ]);
  await expect(dialog(page).getByRole('columnheader')).toHaveText([t.restore.data, t.restore.current, t.restore.backup]);
  await expect(dialog(page)).toContainText(t.restore.replaces);
  await expect(dialog(page).getByTestId('restore-removed')).toHaveText(t.restore.removed.de(5));
  await expect(dialog(page).getByTestId('restore-continue')).toHaveText(t.lang.en.continueIn);
  await expect(dialog(page)).toContainText(t.restore.safetyCopy);
  // Cancel holds the focus, so Enter never replaces anything by accident.
  await expect(dialog(page).getByRole('button', { name: t.common.cancel })).toBeFocused();
  await expect(dialog(page).getByRole('button', { name: t.restore.confirm })).toBeVisible();
  expect(await accessibilityProblems(page, { within: 'dialog', everyRule: false })).toEqual([]);

  await dialog(page).getByRole('button', { name: t.common.cancel }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await readTable(page, 'words')).map((row) => row.id).sort()).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
  expect(await metaValue(page, 'learningLanguage')).toBe('de');
  expect(await metaValue(page, 'onboarding')).toMatchObject({ via: 'welcome' });
});

test('says nothing about a language the backup keeps', async ({ page }) => {
  await seeded(page);
  await choose(page, german);
  await expect(rows(page).first()).toHaveText(`${t.restore.words.de}52`);
  await expect(dialog(page).getByTestId('restore-removed')).toHaveCount(0);
});

test('a damaged file is refused before any dialog, and nothing changes', async ({ page }) => {
  await seeded(page);
  const broken = structuredClone(englishOnly) as { tables: { words: Record<string, unknown>[] } };
  broken.tables.words[0]!.language = 'fr';
  await choose(page, broken);
  await expect(page.getByRole('status').filter({ hasText: t.restore.rejected })).toContainText(t.restore.errors.invalid_language);
  await expect(dialog(page)).toHaveCount(0);
  expect(await readTable(page, 'words')).toHaveLength(5);
});

test('a backup with a time that cannot be is refused with the reason, and nothing changes', async ({ page }) => {
  await seeded(page);
  const before = await readLibrary(page);
  for (const [locale, text] of [['en', en], ['tr', tr], ['de', de]] as const) {
    await page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
    await page.reload();
    for (const broken of [{ ...german, exportedAt: 1e300 }, { ...german, tables: { ...german.tables, words: [word(uuid('w-hund'), 'Hund', 'der', 'köpek', 'de')].map((row) => ({ ...row, createdAt: 1e300 })) } }]) {
      await choose(page, broken);
      await expect(page.getByRole('status').filter({ hasText: text.restore.rejected })).toContainText(text.restore.errors.invalid_date);
      await expect(dialog(page)).toHaveCount(0);
    }
  }
  expect(await readLibrary(page)).toEqual(before);
});

test('a backup with reviews the app does not know is refused with the reason, and nothing changes', async ({ page }) => {
  await seeded(page);
  const before = await readLibrary(page);
  const fsrs = { stability: 3, difficulty: 5, dueAt: 9, lastReviewAt: 5, lastReviewDay: 0, state: 9, learningStep: 0 };
  for (const [locale, text] of [['en', en], ['tr', tr], ['de', de]] as const) {
    await page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
    await page.reload();
    await choose(page, { ...german, tables: { ...german.tables, cards: [{ wordId: uuid('w-hund'), track: 'to_meaning', fsrs, schedulerVersion: 'x' }] } });
    await expect(page.getByRole('status').filter({ hasText: text.restore.rejected })).toContainText(text.restore.errors.invalid_review);
    await expect(dialog(page)).toHaveCount(0);
  }
  expect(await readLibrary(page)).toEqual(before);
});

test('a backup in another format is refused with the reason, whatever its numbers, and nothing changes', async ({ page }) => {
  await seeded(page);
  const { collections: groups, collectionMembers: groupMembers, ...rest } = german.tables;
  const others = [{ ...german, backupVersion: 2 }, { ...german, schemaVersion: 2 }, { ...german, tables: { ...rest, groups, groupMembers } }];
  for (const [locale, text] of [['en', en], ['tr', tr], ['de', de]] as const) {
    await page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
    await page.reload();
    for (const file of others) {
      await choose(page, file);
      await expect(page.getByRole('status').filter({ hasText: text.restore.rejected })).toContainText(text.restore.errors.unknown_format);
      await expect(dialog(page)).toHaveCount(0);
    }
  }
  expect(await readTable(page, 'words')).toHaveLength(5);
});

test('confirming downloads a copy first, replaces everything, and starts over on Home with a notice, in every tab', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'Downloads differ on mobile emulation; covered on desktop and by unit tests');
  await seeded(page);
  await page.evaluate(() => {
    localStorage.setItem('vosli.locale', 'en');
    sessionStorage.setItem('vosli.test-session.de', '{}');
    sessionStorage.setItem('vosli.review-session.de', '{}');
  });
  const other = await context.newPage();
  await other.goto('./#/dictionary');
  await expect(other.locator('h1')).toHaveText(t.nav.dictionary);
  await other.evaluate(() => sessionStorage.setItem('vosli.practice-session.de', '{}'));
  const otherReloaded = other.waitForEvent('load');

  await choose(page, englishOnly);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('button', { name: t.restore.confirm }).click()]);
  expect(download.suggestedFilename()).toMatch(/^vosli-backup-before-restore-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/);

  await expect(page.getByRole('status').filter({ hasText: t.restore.done })).toBeVisible();
  // The backup chose English; Settings' question before a switch is not asked again.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: t.lang.en.switchTitle })).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('#/');
  expect(await page.evaluate(() => [sessionStorage.getItem('vosli.test-session.de'), sessionStorage.getItem('vosli.review-session.de'), localStorage.getItem('vosli.locale')])).toEqual([null, null, 'en']);

  expect((await readTable(page, 'words')).map((row) => [row.id, row.language]).sort()).toEqual([[uuid('en-also'), 'en'], [uuid('en-apple'), 'en'], [uuid('en-pear'), 'en']]);
  expect(await metaValue(page, 'learningLanguage')).toBe('en');
  expect(await metaValue(page, 'onboarding')).toEqual({ via: 'welcome', at: 5 });
  expect(await metaValue(page, 'lastBackupAt')).toBe(EXPORTED_AT);

  await otherReloaded;
  expect(await other.evaluate(() => sessionStorage.getItem('vosli.practice-session.de'))).toBeNull();

  // The backup's workspace opens, with its words there to study, and German is empty as the backup was.
  await expect(page.getByTestId('home-workspace')).toHaveText(t.home.workspace(3));
  await page.goto('./#/dictionary');
  await expect(page.getByRole('link', { name: /apple/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /pear/ })).toBeVisible();
});

test('a backup with lost characters says so before anything changes, and is restored with a mark in their place', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Downloads differ on mobile emulation; covered on desktop and by unit tests');
  await seeded(page);
  const broken = { ...german, tables: { ...german.tables, words: (german.tables.words as object[]).map((row, i) => (i ? row : { ...row, term: 'Hu\0nd' })) } };
  await choose(page, german);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByTestId('restore-marked')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: t.common.cancel }).click();
  await choose(page, broken);
  await expect(dialog(page).getByTestId('restore-marked')).toHaveText(t.restore.marked(1));
  expect(await readTable(page, 'words')).toHaveLength(5);
  await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('button', { name: t.restore.confirm }).click()]);
  await expect(page.getByRole('status').filter({ hasText: t.restore.done })).toBeVisible();
  expect((await readTable(page, 'words')).map((row) => row.term).sort()).toEqual(['Hu\ufffdnd', 'Katze']);
});

test('a German backup comes back ready to study', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Downloads differ on mobile emulation; covered on desktop and by unit tests');
  await seeded(page);
  await choose(page, german);
  await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('button', { name: t.restore.confirm }).click()]);
  await expect(page.getByRole('status').filter({ hasText: t.restore.done })).toBeVisible();
  expect((await readTable(page, 'words')).map((row) => [row.id, row.language]).sort()).toEqual([[uuid('w-hund'), 'de'], [uuid('w-katze'), 'de']]);
  expect(await metaValue(page, 'learningLanguage')).toBe('de');
  expect(await metaValue(page, 'onboarding')).toEqual({ via: 'restore', at: EXPORTED_AT });
  await page.goto('./#/dictionary');
  await expect(page.getByRole('link', { name: /Hund/ })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`fits at 320px with 200% text and passes accessibility checks, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seeded(page);
    await page.evaluate((value) => localStorage.setItem('vosli.theme', value), theme);
    await page.reload();
    await setTextSize(page, 32);
    await choose(page, englishOnly);
    await expect(dialog(page)).toBeVisible();
    const box = (await dialog(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    // Nothing is cut off sideways: the table and its numbers stay inside the dialog.
    expect(await dialog(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const confirm = dialog(page).getByRole('button', { name: t.restore.confirm });
    await confirm.scrollIntoViewIfNeeded();
    await expect(confirm).toBeInViewport();
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await accessibilityProblems(page, { within: 'dialog', everyRule: false })).toEqual([]);
  });
}
