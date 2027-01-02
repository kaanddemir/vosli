import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { accessibilityProblems, overflowing, setTextSize, sidewaysScroll } from './layout';
import { readLibrary, readTable, wordRecord, writeTables } from './library';
import { COLLECTION_NAME_MAX } from '../src/core/limits';
import { MAX_IMPORT_BYTES } from '../src/core/tabular';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { t } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { uuid } from '../tests/support/ids';

/** Text longer than a field takes: it stays as it was entered, the field that holds it says so, and nothing is cut. */

const LOCALES = { tr, en, de } as const;
/** A compound no line can break, and a long note as learners copy them. */
const COMPOUND = 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz'.repeat(5);
const NOTE = 'bir işi zamanında yapmak için gereken bütün hazırlıkları önceden tamamlamak '.repeat(5).trim();
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const field = (page: Page, id: string) => page.locator(`#${id}`);

async function open(page: Page, hash: string, locale?: string) {
  await page.goto('./');
  await expect(page.locator('main')).toBeVisible();
  if (locale) await page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
  await page.goto(`./${hash}`);
  await page.reload();
  await expect(heading(page)).toBeVisible();
}

/** Every write from now on finds the device full. */
const fillDevice = (page: Page) =>
  page.evaluate(() => {
    for (const method of ['add', 'put'] as const) {
      IDBObjectStore.prototype[method] = () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      };
    }
  });

test.describe('the word form', () => {
  test('keeps an overlong text whole, says so beside its field, and saves once it fits', async ({ page }) => {
    await open(page, '#/dictionary/new');
    await page.getByRole('radio', { name: 'das' }).check({ force: true });
    await field(page, 'word-term').fill(COMPOUND);
    await expect(page.locator('#word-term-error')).toHaveText(t.wordForm.tooLong(COMPOUND.length));
    await field(page, 'word-meaning').fill(`yasa, ${NOTE}`);
    await expect(page.locator('#word-meaning-error')).toHaveText(t.wordForm.meaningTooLong(NOTE.length));
    await field(page, 'word-plural').fill(COMPOUND);
    await expect(page.locator('#word-plural-error')).toHaveText(t.wordForm.tooLong(COMPOUND.length));
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(field(page, 'word-term')).toBeFocused();
    await expect(field(page, 'word-term')).toHaveValue(COMPOUND);
    await expect(field(page, 'word-meaning')).toHaveValue(`yasa, ${NOTE}`);
    await expect(field(page, 'word-plural')).toHaveValue(COMPOUND);
    for (const id of ['word-term', 'word-meaning', 'word-plural']) {
      await expect(field(page, id)).toHaveAttribute('aria-invalid', 'true');
      await expect(field(page, id)).toHaveAttribute('aria-describedby', new RegExp(`${id}-error`));
    }

    // Each field in turn, and the message goes as soon as its text fits.
    await field(page, 'word-term').fill('x'.repeat(300));
    await expect(page.locator('#word-term-error')).toHaveCount(0);
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(field(page, 'word-meaning')).toBeFocused();
    await field(page, 'word-meaning').fill('yasa');
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(field(page, 'word-plural')).toBeFocused();
    await field(page, 'word-plural').fill('y'.repeat(300));
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(heading(page)).toContainText('x'.repeat(300));
    expect(await readTable(page, 'words')).toMatchObject([{ term: 'x'.repeat(300), plural: 'y'.repeat(300), meanings: ['yasa'] }]);
  });

  test('changes the article of a word whose meanings and term are longer than may be typed', async ({ page }) => {
    await open(page, '#/dictionary');
    const id = uuid('long');
    const meanings = ['göl', ...['a', 'b', 'c'].map((letter) => `${letter} ${NOTE}`)];
    await writeTables(page, { words: [{ ...wordRecord(id, COMPOUND, 'der', 'x'), meanings }] });
    await open(page, `#/dictionary/${id}/edit`);
    await page.getByRole('radio', { name: 'die' }).check({ force: true });
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(heading(page)).toContainText(COMPOUND);
    expect(await readTable(page, 'words')).toMatchObject([{ id, article: 'die', term: COMPOUND, meanings }]);
  });

  test('stays quick with thousands of commas, and says they do not fit', async ({ page }) => {
    await open(page, '#/dictionary/new');
    await field(page, 'word-term').fill('Haus');
    const started = Date.now();
    await field(page, 'word-meaning').fill(Array.from({ length: 3000 }, (_, i) => `anlam ${i}`).join(','));
    await expect(page.locator('#word-meaning-error')).toHaveText(t.wordForm.tooLarge);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test('says when the device is full, and keeps what was typed', async ({ page }) => {
    await open(page, '#/dictionary/new');
    await field(page, 'word-term').fill('Haus');
    await field(page, 'word-meaning').fill('ev');
    await fillDevice(page);
    await page.getByRole('button', { name: t.common.save }).click();
    await expect(page.getByRole('alert')).toHaveText(`${t.common.saveFailed} ${t.common.makeRoom}`);
    await expect(field(page, 'word-term')).toHaveValue('Haus');
    expect(await readTable(page, 'words')).toEqual([]);
  });
});

test('a collection name is refused whole above its limit, wherever it is given', async ({ page }) => {
  const long = 'Sommerferien '.repeat(8).trim();
  await open(page, '#/collections');
  await page.getByRole('main').getByRole('button', { name: t.collections.create }).first().click();
  const name = field(page, 'collection-name');
  await name.fill(long);
  await expect(name).toHaveValue(long);
  await expect(page.locator('#collection-name-error')).toHaveText(t.collections.nameErrors.too_long(long.length));
  await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
  await expect(name).toBeFocused();
  expect(await readTable(page, 'collections')).toEqual([]);
  await name.fill('x'.repeat(COLLECTION_NAME_MAX));
  await expect(page.locator('#collection-name-error')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
  await expect(heading(page)).toHaveText('x'.repeat(COLLECTION_NAME_MAX));

  await open(page, '#/import');
  await field(page, 'import-text').fill('das Haus - ev');
  await page.getByRole('button', { name: t.import.next }).click();
  await field(page, 'import-target').selectOption({ label: t.import.targetNew });
  await page.locator('.review-commit .btn-primary').click();
  await expect(page.locator('#import-list-error')).toHaveText(t.collections.nameErrors.empty);
  await expect(field(page, 'import-list-name')).toBeFocused();
  // Counted as it would be stored, without the spaces around it.
  await field(page, 'import-list-name').fill(`  ${long} `);
  await expect(field(page, 'import-list-name')).toHaveValue(`  ${long} `);
  await expect(page.locator('#import-list-error')).toHaveText(t.collections.nameErrors.too_long(long.length));
});

test('a collection named on the page of a word says how long the name is', async ({ page }) => {
  await open(page, '#/dictionary');
  await writeTables(page, { words: [wordRecord(uuid('haus'), 'Haus', 'das', 'ev')] });
  await open(page, `#/dictionary/${uuid('haus')}`);
  await page.getByRole('button', { name: t.dictionary.manageLists }).click();
  await field(page, 'new-list-name').fill('x'.repeat(95));
  await expect(field(page, 'new-list-name')).toHaveAccessibleDescription(t.collections.nameErrors.too_long(95));
});

test.describe('an import', () => {
  test('says beside the field what is too long, and that a very long source text is not kept', async ({ page }) => {
    await open(page, '#/import');
    const cell = 'uzun '.repeat(1000).trim();
    await field(page, 'import-text').fill(`das Haus - ${cell}\ndie Tür - kapı`);
    await page.getByRole('button', { name: t.import.next }).click();
    const row = page.getByTestId('review-row').first();
    const meaning = row.getByLabel(t.lang.de.meaning, { exact: true });
    await expect(meaning).toHaveValue(cell);
    await expect(meaning).toHaveAttribute('aria-invalid', 'true');
    await expect(row.locator('.form-error')).toHaveText(t.wordForm.meaningTooLong(cell.length));
    await expect(row.getByTestId('row-source-dropped')).toHaveCount(0);
    // The line above the field only says which row it is, before and after the text fits.
    const lines = () => row.locator('.row-detail').first().evaluate((node) => Math.round(node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight)));
    expect(await lines()).toBe(2);
    await meaning.fill(cell.slice(0, 299));
    await expect(row.locator('.form-error')).toHaveCount(0);
    expect(await lines()).toBe(2);
    await meaning.fill(cell);
    await expect(row.locator('.form-error')).toHaveCount(1);
    expect((await row.locator('.row-detail').first().innerText()).length).toBeLessThan(310);
    await meaning.fill('ev');
    await expect(row.locator('.form-error')).toHaveCount(0);
    await expect(row.getByTestId('row-source-dropped')).toHaveText(t.import.sourceNotKept);
    await page.locator('.review-commit .btn-primary').click();
    await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
    await expect(heading(page)).toHaveText(t.import.doneTitle);
    expect((await readTable(page, 'importRows')).filter((entry) => 'extracted' in entry)).toEqual([]);
    expect((await readTable(page, 'words')).map((word) => word.meanings)).toContainEqual(['ev']);
  });

  test('names the word that would get too many meanings, and saves nothing', async ({ page }) => {
    await open(page, '#/dictionary');
    await writeTables(page, { words: [{ ...wordRecord(uuid('bank'), 'Bank', 'die', 'banka'), meanings: ['banka', ...Array.from({ length: 999 }, (_, i) => `anlam ${i}`)] }] });
    await open(page, '#/import');
    await field(page, 'import-text').fill('das Haus - ev\ndie Bank - banka, sıra');
    await page.getByRole('button', { name: t.import.next }).click();
    const before = await readLibrary(page);
    await page.locator('.review-commit .btn-primary').click();
    await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
    await expect(page.getByRole('alert')).toHaveText(t.import.wordTooLarge('Bank'));
    expect(await readLibrary(page)).toEqual(before);
  });

  test('refuses more pasted text than a file may hold, and keeps it for splitting', async ({ page }) => {
    await open(page, '#/import');
    await page.evaluate((length) => {
      const area = document.querySelector<HTMLTextAreaElement>('#import-text')!;
      area.value = 'das Haus - ev\n'.repeat(Math.ceil(length / 14) + 1);
      area.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }, MAX_IMPORT_BYTES);
    await page.getByRole('button', { name: t.import.next }).click();
    await expect(page.getByRole('alert')).toHaveText(t.import.textTooLarge);
    expect(await field(page, 'import-text').evaluate((area: HTMLTextAreaElement) => area.value.length)).toBeGreaterThan(MAX_IMPORT_BYTES);
  });
});

test.describe('a backup', () => {
  const tables = { words: [] as unknown[], cards: [], reviewLogs: [] as unknown[], collections: [], collectionMembers: [], sources: [], importRows: [], meta: [{ key: 'learningLanguage', value: 'de' }] as unknown[] };
  const backup = (over: Partial<typeof tables>) => ({ app: 'vosli', backupVersion: 1, schemaVersion: 1, exportedAt: 1_767_225_600_000, tables: { ...tables, ...over } });
  const choose = (page: Page, content: unknown) => page.locator('input[type=file]').setInputFiles({ name: 'vosli.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) });
  const haus = wordRecord(uuid('haus'), 'Haus', 'das', 'ev', { language: 'de' });

  test('is refused with its reason, and the device keeps what it had', async ({ page }) => {
    await open(page, '#/settings');
    await writeTables(page, { words: [wordRecord(uuid('tuer'), 'Tür', 'die', 'kapı')] });
    const before = await readLibrary(page);
    for (const [content, reason] of [
      [backup({ words: [{ ...haus, note: 'x' }] }), t.restore.errors.unknown_field],
      [backup({ meta: [...tables.meta, { key: 'other', value: 1 }] }), t.restore.errors.unknown_field],
      [backup({ words: [{ ...haus, meanings: ['x'.repeat(2001)] }] }), t.restore.errors.too_large],
    ] as const) {
      await choose(page, content);
      await expect(page.getByRole('status').filter({ hasText: reason })).toHaveText(`${t.restore.rejected} ${reason}`);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    expect(await readLibrary(page)).toEqual(before);
  });

  test('says it is at work while a large one is restored, and shows how far', async ({ page }) => {
    await open(page, '#/settings');
    const reviewLogs = Array.from({ length: 40_000 }, (_, i) => ({ id: uuid(`log${i}`), mode: 'practice', wordId: haus.id, track: 'to_word', at: 1_700_000_000_000 + i, result: 'correct' }));
    await choose(page, backup({ words: [haus], reviewLogs }));
    const dialog = page.getByRole('dialog', { name: t.restore.title });
    await expect(dialog.getByTestId('restore-state')).toHaveText(t.restore.safetyCopy);
    await expect(dialog.getByRole('progressbar')).toHaveCount(0);
    // Noted in the page itself, since the restore ends in a reload.
    await page.evaluate(() => {
      const seen: string[] = [];
      new MutationObserver(() => {
        const bar = document.querySelector('dialog [role=progressbar]');
        if (!bar) return;
        seen.push(`${bar.getAttribute('aria-valuenow')}|${document.querySelector('#restore-title')?.textContent}|${document.querySelector('[data-testid=restore-state]')?.textContent}`);
        sessionStorage.setItem('seen', JSON.stringify(seen));
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    await dialog.getByRole('button', { name: t.restore.confirm }).click();
    await expect(page.getByText(t.restore.done)).toBeVisible({ timeout: 60_000 });
    const seen = JSON.parse((await page.evaluate(() => sessionStorage.getItem('seen'))) ?? '[]') as string[];
    expect(seen.every((entry) => entry.endsWith(`|${t.restore.runningTitle}|${t.restore.running}`))).toBe(true);
    const shares = seen.map((entry) => Number(entry.split('|')[0]));
    expect(shares[0]).toBe(0);
    expect(shares.some((share) => share > 0 && share < 100)).toBe(true);
    expect((await readTable(page, 'reviewLogs')).length).toBe(40_000);
  });

  test('is offered in a dialog that fits a narrow screen with large text, in every language', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    for (const [locale, strings] of Object.entries(LOCALES)) {
      await open(page, '#/settings', locale);
      await setTextSize(page, 32);
      await choose(page, backup({ words: [haus] }));
      const dialog = page.getByRole('dialog', { name: strings.restore.title });
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth), locale).toBe(0);
    }
  });

  test('that finds the device full leaves everything, and says so', async ({ page }) => {
    await open(page, '#/settings');
    await writeTables(page, { words: [wordRecord(uuid('tuer'), 'Tür', 'die', 'kapı')], meta: [{ key: 'lastBackupAt', value: 5 }] });
    await choose(page, backup({ words: [haus] }));
    const dialog = page.getByRole('dialog', { name: t.restore.title });
    await expect(dialog).toBeVisible();
    await fillDevice(page);
    await dialog.getByRole('button', { name: t.restore.confirm }).click();
    await expect(page.getByRole('status').filter({ hasText: t.restore.failed })).toHaveText(`${t.restore.failed} ${t.common.makeRoom}`);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await readTable(page, 'words')).toMatchObject([{ term: 'Tür' }]);
  });
});

test('every warning fits a narrow screen with large text, in every language and both themes', async ({ page }, info) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 640 });
  for (const [locale, strings] of Object.entries(LOCALES)) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, '#/dictionary/new', locale);
      await setTextSize(page, 32);
      await page.getByRole('radio', { name: 'das' }).check({ force: true });
      await field(page, 'word-term').fill(COMPOUND);
      await field(page, 'word-meaning').fill(NOTE);
      await field(page, 'word-plural').fill(COMPOUND);
      await expect(page.locator('.form-error')).toHaveText([strings.wordForm.tooLong(COMPOUND.length), strings.wordForm.meaningTooLong(NOTE.length), strings.wordForm.tooLong(COMPOUND.length)]);
      expect(await sidewaysScroll(page), `form ${locale} ${scheme}`).toBe(0);
      expect(await overflowing(page), `form ${locale} ${scheme}`).toEqual([]);
      expect(await accessibilityProblems(page), `form ${locale} ${scheme}`).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/form-${info.project.name}-${locale}-${scheme}.png`, fullPage: true });

      await open(page, '#/import', locale);
      await setTextSize(page, 32);
      await field(page, 'import-text').fill(`das ${COMPOUND} - ${NOTE}`);
      await page.getByRole('button', { name: strings.import.next }).click();
      await expect(page.locator('.form-error')).toHaveCount(2);
      expect(await sidewaysScroll(page), `import ${locale} ${scheme}`).toBe(0);
      expect(await overflowing(page), `import ${locale} ${scheme}`).toEqual([]);
      expect(await accessibilityProblems(page), `import ${locale} ${scheme}`).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/import-${info.project.name}-${locale}-${scheme}.png`, fullPage: true });

      await open(page, '#/collections', locale);
      await setTextSize(page, 32);
      await page.getByRole('main').getByRole('button', { name: strings.collections.create }).first().click();
      await field(page, 'collection-name').fill('x'.repeat(95));
      await expect(page.locator('#collection-name-error')).toHaveText(strings.collections.nameErrors.too_long(95));
      expect(await page.getByRole('dialog').evaluate((node) => node.scrollWidth - node.clientWidth), `name ${locale} ${scheme}`).toBe(0);
      expect(await accessibilityProblems(page, { within: 'dialog', everyRule: false }), `name ${locale} ${scheme}`).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/name-${info.project.name}-${locale}-${scheme}.png` });
    }
  }
});
