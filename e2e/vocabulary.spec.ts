import { type Locator, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readTable, withIdsIn, wordRecord, writeTables } from './library';
import { accessibilityProblems, atEachSize, overflowing, setTextSize, settled, sidewaysScroll } from './layout';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { t } from '../src/i18n/strings';
import { tr } from '../src/i18n/tr';
import { anyCount, anyText, escapeRe, label } from './labels';
import { uuid } from '../tests/support/ids';

async function open(page: Page, hash = '#/') {
  await page.goto(`./${hash}`);
  await page.reload();
  await expect(page.locator('h1')).toBeVisible();
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const main = (page: Page) => page.getByRole('main');

const makeWord = (id: string, term: string, article: string | null, meanings: string[], extra: Record<string, unknown> = {}) => wordRecord(id, term, article, meanings, extra);
const fsrs = { stability: 3, difficulty: 5, dueAt: 9_999_999_999_999, lastReviewAt: 5, lastReviewDay: 0, state: 2, learningStep: 0 };

const longLemma = 'Donaudampfschifffahrtsgesellschaftskapitänsmütze';
const longMeaning = 'Tuna buharlı gemi işletmeciliği şirketi kaptanının şapkası, uzun bir Türkçe karşılık';
const longList = 'Bölüm 1 — Kelime listesi 2026 (son hali, düzeltilmiş) kopya';

const LIBRARY = {
  words: [
    makeWord('apfel', 'Apfel', 'der', ['elma'], { favoritedAt: 2 }),
    makeWord('fuss', 'Fuß', 'der', ['ayak']),
    makeWord('see', 'See', 'der', ['göl']),
    makeWord('long', longLemma, 'die', [longMeaning]),
    makeWord('essen', 'Essen', 'das', ['yemek']),
  ],
  cards: [{ wordId: 'apfel', track: 'to_meaning', fsrs, schedulerVersion: 'fsrs-6' }],
  reviewLogs: [{ id: 'log-1', mode: 'practice', wordId: 'apfel', track: 'to_meaning', at: 5, result: 'correct' }],
  sources: [{ id: 's1', fileName: 'bolum-1.pdf', fileHash: 'h1', importedAt: 1_780_000_000_000 }],
  collections: [
    { id: 'g-pdf', kind: 'pdf', name: 'bolum-1.pdf', position: 0, sourceId: 's1', createdAt: 1 },
    { id: 'g-a', kind: 'custom', name: 'Zor', position: 1, sourceId: null, createdAt: 1 },
    { id: 'g-b', kind: 'custom', name: longList, position: 2, sourceId: null, createdAt: 1 },
  ],
  collectionMembers: [
    { collectionId: 'g-pdf', wordId: 'apfel', addedAt: 1 },
    { collectionId: 'g-a', wordId: 'apfel', addedAt: 1 },
    { collectionId: 'g-a', wordId: 'long', addedAt: 1 },
    { collectionId: 'g-b', wordId: 'apfel', addedAt: 1 },
  ],
  importRows: [{ sourceId: 's1', page: 1, rowIndex: 0, wordId: 'apfel' }],
};

async function seed(page: Page, data: Record<string, unknown[]> = LIBRARY) {
  await writeTables(page, data);
}

async function seeded(page: Page, hash: string) {
  await open(page);
  await seed(page);
  await open(page, hash);
}

async function axe(page: Page, label: string) {
  expect(await accessibilityProblems(page), label).toEqual([]);
}

const fillWord = async (page: Page, term: string, meaning: string) => {
  await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill(term);
  await page.getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill(meaning);
};
const save = (scope: Page | Locator) => scope.getByRole('button', { name: t.common.save, exact: true }).click();

test.describe('manual vocabulary', () => {
  test('adds a word from the empty dictionary and finds it again', { tag: '@smoke' }, async ({ page }) => {
    await open(page, '#/dictionary');
    await page.getByRole('link', { name: t.dictionary.addWord }).click();
    await expect(heading(page)).toHaveText(t.wordForm.newTitle);
    await fillWord(page, 'der Apfel', 'elma, alma');
    await save(page);
    await expect(heading(page)).toHaveText('der Apfel');
    await expect(main(page)).toContainText('elma');
    await expect(main(page)).toContainText('alma');
    const [word] = await readTable(page, 'words');
    expect(word).toMatchObject({ term: 'Apfel', article: 'der', pos: 'noun', identityKey: 'Apfel|der' });
    await main(page).getByRole('link', { name: t.nav.dictionary }).click();
    await expect(page.getByRole('link', { name: /der Apfel/ })).toBeVisible();
  });

  test('requires both fields and moves focus to the first problem', async ({ page }) => {
    await open(page, '#/dictionary/new');
    await save(page);
    await expect(page.getByText(t.wordForm.errors.term_missing)).toBeVisible();
    await expect(page.getByRole('textbox', { name: t.lang.de.word, exact: true })).toBeFocused();
    await expect(page.getByRole('textbox', { name: t.lang.de.word, exact: true })).toHaveAttribute('aria-invalid', 'true');
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('Apfel');
    await save(page);
    await expect(page.getByText(t.wordForm.errors.meaning_missing)).toBeVisible();
    await expect(page.getByRole('textbox', { name: t.lang.de.meaning, exact: true })).toBeFocused();
    expect(await readTable(page, 'words')).toEqual([]);
  });

  test('the article control and German letters work', async ({ page }) => {
    await open(page, '#/dictionary/new');
    await page.getByRole('radio', { name: 'die', exact: true }).check();
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('Gr');
    await page.getByRole('button', { name: t.wordForm.insert('ö') }).click();
    await page.getByRole('button', { name: t.wordForm.insert('ß') }).click();
    await expect(page.getByRole('textbox', { name: t.lang.de.word, exact: true })).toHaveValue('Größ');
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).pressSequentially('e');
    await page.getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill('boy');
    await page.getByLabel(t.wordForm.plural).fill('die Größen');
    await save(page);
    await expect(heading(page)).toHaveText('die Größe');
    await expect(main(page)).toContainText('die Größen');
  });

  test('stops an exact duplicate and links to the existing word', async ({ page }) => {
    await seeded(page, '#/dictionary/new');
    await fillWord(page, 'der Apfel', 'elma');
    await save(page);
    const panel = page.getByRole('alert');
    await expect(panel).toContainText(t.wordForm.exists);
    await expect(panel).toBeFocused();
    expect((await readTable(page, 'words')).length).toBe(5);
    await panel.getByRole('link', { name: /der Apfel/ }).click();
    await expect(heading(page)).toHaveText('der Apfel');
  });

  test('offers to add a new meaning, or keep a homonym separate', async ({ page }) => {
    await seeded(page, '#/dictionary/new');
    await fillWord(page, 'der Apfel', 'elma, alma');
    await save(page);
    await page.getByRole('button', { name: t.wordForm.addMeaning }).click();
    await expect(heading(page)).toHaveText('der Apfel');
    await expect(main(page)).toContainText('alma');

    await page.goto('./#/dictionary/new');
    await fillWord(page, 'der See', 'deniz');
    await save(page);
    const panel = page.getByRole('alert');
    await expect(panel).toContainText(t.wordForm.reasons.meaning);
    // Saving again would only ask again. Both ways on are in the panel.
    await expect(page.getByRole('button', { name: t.common.save, exact: true })).toBeDisabled();
    const [join, separate] = await Promise.all([t.wordForm.join, t.wordForm.separate].map((name) => panel.getByRole('button', { name }).evaluate((button) => {
      const label = document.createRange();
      label.selectNodeContents(button);
      const { paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = getComputedStyle(button);
      const needed = [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth].reduce((sum, side) => sum + parseFloat(side), label.getBoundingClientRect().width);
      const row = button.parentElement!;
      const { y, width } = button.getBoundingClientRect();
      return { y, width, needed, lines: label.getClientRects().length, room: row.getBoundingClientRect().width - parseFloat(getComputedStyle(row).columnGap), row: row.getBoundingClientRect().width };
    })));
    expect([join!.lines, separate!.lines]).toEqual([1, 1]);
    // Side by side in equal shares, a longer label taking what it needs. Only without the room for both does each get a row.
    const fits = join!.needed + separate!.needed <= join!.room + 0.5;
    expect(separate!.y === join!.y).toBe(fits);
    const widths = fits ? [join!.room - Math.max(join!.room / 2, separate!.needed), Math.max(join!.room / 2, separate!.needed)] : [join!.row, join!.row];
    for (const [at, button] of [join!, separate!].entries()) expect(Math.abs(button.width - widths[at]!)).toBeLessThan(1);
    await panel.getByRole('button', { name: t.wordForm.separate }).click();
    await expect(heading(page)).toHaveText('der See');
    expect((await readTable(page, 'words')).filter((word) => word.term === 'See').length).toBe(2);
  });

  test('keeps essen and das Essen as separate entries without asking', async ({ page }) => {
    await seeded(page, '#/dictionary/new');
    await fillWord(page, 'essen', 'yemek yemek');
    await save(page);
    await expect(heading(page)).toHaveText('essen');
    const words = await readTable(page, 'words');
    expect(words.filter((word) => String(word.term).toLowerCase() === 'essen').map((word) => word.identityKey).sort()).toEqual(['Essen|das', 'essen|']);
  });

  test('asks before adding the same noun with another article', async ({ page }) => {
    await seeded(page, '#/dictionary/new');
    await fillWord(page, 'die See', 'göl');
    await save(page);
    await expect(page.getByRole('alert')).toContainText(t.wordForm.reasons.article);
    expect((await readTable(page, 'words')).filter((word) => word.term === 'See').length).toBe(1);
  });

  test('editing keeps the id and all learning history', async ({ page }) => {
    await seeded(page, '#/dictionary/apfel');
    const [cards, logs] = [await readTable(page, 'cards'), await readTable(page, 'reviewLogs')];
    await page.getByRole('link', { name: t.dictionary.edit }).click();
    await expect(heading(page)).toHaveText(t.wordForm.editTitle);
    await expect(page.getByRole('textbox', { name: t.lang.de.meaning, exact: true })).toHaveValue('elma');
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('Äpfelchen');
    await page.getByRole('radio', { name: 'das', exact: true }).check();
    await save(page);
    await expect(heading(page)).toHaveText('das Äpfelchen');
    expect(page.url()).toContain('#/dictionary/apfel');
    expect(await readTable(page, 'cards')).toEqual(cards);
    expect(await readTable(page, 'reviewLogs')).toEqual(logs);
  });

  test('editing cannot take the identity of another word', async ({ page }) => {
    await seeded(page, '#/dictionary/fuss/edit');
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('Apfel');
    await save(page);
    await expect(page.getByRole('alert')).toContainText(t.wordForm.exists);
    expect((await readTable(page, 'words')).find((word) => word.id === 'fuss')?.term).toBe('Fuß');
  });

  test('favorites toggle, show in the list and filter it', async ({ page }) => {
    await seeded(page, '#/dictionary/fuss');
    const star = page.getByRole('button', { name: t.dictionary.favoriteOn });
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(page.getByRole('button', { name: t.dictionary.favoriteOff })).toHaveAttribute('aria-pressed', 'true');
    await open(page, '#/dictionary');
    await page.getByRole('radio', { name: t.dictionary.filterFavorites }).check();
    await expect(page.locator('.row-press')).toHaveCount(2);
    await page.getByRole('searchbox', { name: t.dictionary.searchLabel }).fill('ayak');
    await expect(page.locator('.row-press')).toHaveCount(1);
    await page.getByRole('searchbox', { name: t.dictionary.searchLabel }).fill('');
    await page.getByRole('radio', { name: t.dictionary.filterAll }).check();
    await expect(page.locator('.row-press')).toHaveCount(5);
  });

  test('an empty favorites filter says so', async ({ page }) => {
    await open(page);
    await seed(page, { words: [makeWord('a', 'Fuß', 'der', ['ayak'])] });
    await open(page, '#/dictionary');
    await page.getByRole('radio', { name: t.dictionary.filterFavorites }).check();
    await expect(page.getByText(t.dictionary.noFavorites)).toBeVisible();
  });

  test('searches German and Turkish, in any case', async ({ page }) => {
    await seeded(page, '#/dictionary');
    const search = page.getByRole('searchbox', { name: t.dictionary.searchLabel });
    await search.fill('FUSS');
    await expect(page.locator('.row-press')).toHaveCount(1);
    await search.fill('AYAK');
    await expect(page.locator('.row-press').first()).toContainText('Fuß');
  });

  test('deleting asks first and removes the word with its history; adding it back starts fresh', { tag: '@smoke' }, async ({ page }) => {
    await seeded(page, '#/dictionary/apfel');
    await page.getByRole('button', { name: t.dictionary.deleteWord }).click();
    const dialog = page.getByRole('dialog', { name: t.dictionary.deleteTitle('der Apfel') });
    await expect(dialog.getByRole('button', { name: t.common.cancel })).toBeFocused();
    await dialog.getByRole('button', { name: t.common.cancel }).click();
    await expect(heading(page)).toHaveText('der Apfel');
    expect((await readTable(page, 'words')).some((word) => word.id === 'apfel')).toBe(true);

    await page.getByRole('button', { name: t.dictionary.deleteWord }).click();
    await page.getByRole('dialog').getByRole('button', { name: t.common.delete }).click();
    await expect(heading(page)).toHaveText(t.dictionary.title);
    await expect(page.getByRole('link', { name: /der Apfel/ })).toHaveCount(0);
    for (const table of ['words', 'cards', 'reviewLogs', 'collectionMembers', 'importRows']) expect(JSON.stringify(await readTable(page, table))).not.toContain('"apfel"');

    await page.getByRole('link', { name: t.dictionary.addWord }).click();
    await fillWord(page, 'der Apfel', 'elma');
    await save(page);
    await expect(heading(page)).toHaveText('der Apfel');
    expect(page.url()).not.toContain('#/dictionary/apfel');
    await expect(main(page)).not.toContainText('bolum-1.pdf');
  });

  test('a word shows its collections and sources', async ({ page }) => {
    await seeded(page, '#/dictionary/apfel');
    await expect(page.getByRole('link', { name: /bolum-1\.pdf/ })).toContainText(t.collections.kind.pdf);
    await expect(page.getByRole('link', { name: /Zor/ })).toContainText(t.collections.kind.custom);
    await expect(page.getByRole('heading', { name: t.dictionary.sources })).toBeVisible();
  });
});

test.describe('collections', () => {
  test('creates a list, adds words with search, and counts them', { tag: '@smoke' }, async ({ page }) => {
    await seeded(page, '#/collections');
    await page.getByRole('button', { name: t.collections.create }).click();
    const dialog = page.getByRole('dialog', { name: t.collections.create });
    await expect(dialog.getByLabel(t.collections.collectionName)).toBeFocused();
    await dialog.getByLabel(t.collections.collectionName).fill('zor');
    await save(dialog);
    await expect(dialog).toContainText(t.collections.nameErrors.taken);
    await dialog.getByLabel(t.collections.collectionName).fill('Şarkılar');
    await save(dialog);
    await expect(heading(page)).toHaveText('Şarkılar');

    await page.getByRole('button', { name: t.collections.addWords }).click();
    const picker = page.getByRole('dialog');
    await expect(picker.getByRole('button', { name: t.collections.addSelected(0) })).toBeDisabled();
    await picker.getByRole('searchbox').fill('ayak');
    await picker.getByRole('checkbox').check();
    await picker.getByRole('searchbox').fill('');
    await picker.getByRole('checkbox', { name: /Essen/ }).check();
    await picker.getByRole('button', { name: t.collections.addSelected(2) }).click();
    await expect(page.locator('.list .row-press')).toHaveCount(4); // Two words, rename, delete.
    await expect(main(page)).toContainText(t.common.words(2));
    await page.getByRole('main').getByRole('link', { name: t.nav.collections }).click();
    await expect(page.getByRole('link', { name: /Şarkılar/ })).toContainText('2');
  });

  test('removing from a list keeps the word elsewhere, and can be undone', async ({ page }) => {
    await seeded(page, '#/collections/g-a');
    const before = (await readTable(page, 'collectionMembers')).find((m) => m.collectionId === 'g-a' && m.wordId === 'apfel');
    const others = ['words', 'cards', 'reviewLogs'];
    const kept = await Promise.all(others.map((table) => readTable(page, table)));
    // Rows open their word; nothing on them removes it.
    await expect(main(page).getByRole('button', { name: new RegExp(escapeRe(t.collections.removeSelected), 'i') })).toHaveCount(0);
    await page.getByRole('button', { name: t.common.select }).click();
    await expect(page.getByRole('button', { name: t.collections.removeSelected })).toBeDisabled();
    await expect(page.getByRole('button', { name: t.common.delete, exact: true })).toHaveCount(0);
    await page.getByRole('checkbox', { name: /Apfel/ }).check();
    await expect(page.getByRole('status').filter({ hasText: t.common.selected(1) })).toBeVisible();
    await page.getByRole('button', { name: t.collections.removeSelected }).click();
    await expect(page.getByRole('status').filter({ hasText: t.collections.removed('der Apfel') })).toBeVisible();
    await expect(main(page)).toContainText(t.common.words(1));
    // Selection ends, and focus goes back to the button that began it.
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: t.common.select })).toBeFocused();
    const members = await readTable(page, 'collectionMembers');
    expect(members.filter((m) => m.wordId === 'apfel').map((m) => m.collectionId).sort()).toEqual(['g-b', 'g-pdf']);
    expect(await Promise.all(others.map((table) => readTable(page, table)))).toEqual(kept);
    await page.getByRole('button', { name: t.common.undo }).click();
    await expect(main(page)).toContainText(t.common.words(2));
    expect((await readTable(page, 'collectionMembers')).find((m) => m.collectionId === 'g-a' && m.wordId === 'apfel')).toEqual(before);
  });

  test('takes several words out at once with the keyboard, and undoes them together', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Desktop keyboard flow');
    await seeded(page, '#/collections/g-a');
    const before = await readTable(page, 'collectionMembers');
    await page.getByRole('button', { name: t.common.select }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: t.common.cancel })).toBeFocused();
    await page.getByRole('button', { name: t.common.selectAll }).click();
    await expect(page.getByRole('status').filter({ hasText: t.common.selected(2) })).toBeVisible();
    // The list's own actions step aside while choosing, so deleting the list is never beside taking words out.
    await expect(page.getByRole('button', { name: t.collections.deleteCollection })).toHaveCount(0);
    await page.getByRole('button', { name: t.collections.removeSelected }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: t.collections.removedMany(2) })).toBeVisible();
    await expect(page.getByText(t.collections.emptyCollection)).toBeVisible();
    await expect(page.getByRole('link', { name: t.collections.createWord })).toBeVisible();
    await page.getByRole('button', { name: t.common.undo }).click();
    await expect(main(page)).toContainText(t.common.words(2));
    expect(await readTable(page, 'collectionMembers')).toEqual(before);
    await page.getByRole('button', { name: t.common.select }).click();
    await page.getByRole('button', { name: t.common.cancel }).click();
    await expect(page.getByRole('button', { name: t.collections.deleteCollection })).toBeVisible();
    await expect(page.getByRole('link', { name: /Apfel/ })).toHaveAttribute('href', '#/collections/g-a/apfel');
  });

  test('renames a list', async ({ page }) => {
    await seeded(page, '#/collections/g-a');
    await page.getByRole('button', { name: t.collections.renameCollection }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel(t.collections.collectionName)).toHaveValue('Zor');
    await dialog.getByLabel(t.collections.collectionName).fill('Çok zor');
    await save(dialog);
    await expect(heading(page)).toHaveText('Çok zor');
    await expect(page.getByRole('button', { name: t.collections.renameCollection })).toBeVisible();
  });

  test('deleting a list keeps its words, history and other memberships', async ({ page }) => {
    await seeded(page, '#/collections/g-a');
    const tables = ['words', 'cards', 'reviewLogs', 'importRows', 'sources'];
    const before = await Promise.all(tables.map((table) => readTable(page, table)));
    await page.getByRole('button', { name: t.collections.deleteCollection }).click();
    const dialog = page.getByRole('dialog', { name: t.collections.deleteTitle('Zor') });
    await dialog.getByRole('button', { name: t.common.delete }).click();
    await expect(heading(page)).toHaveText(t.collections.title);
    await expect(page.getByRole('link', { name: /^Zor/ })).toHaveCount(0);
    expect(await Promise.all(tables.map((table) => readTable(page, table)))).toEqual(before);
    expect((await readTable(page, 'collectionMembers')).map((m) => m.collectionId).sort()).toEqual(['g-b', 'g-pdf']);
  });

  test('a PDF collection can be renamed and deleted, but its words cannot change', async ({ page }) => {
    await seeded(page, '#/collections/g-pdf');
    await expect(main(page)).toContainText(t.collections.kind.pdf);
    await expect(page.getByRole('button', { name: t.collections.deleteCollection })).toBeVisible();
    for (const name of [t.collections.addWords, t.common.select]) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    const before = await Promise.all(['collectionMembers', 'sources', 'importRows'].map((table) => readTable(page, table)));

    await page.getByRole('button', { name: t.collections.renameCollection }).click();
    const dialog = page.getByRole('dialog', { name: t.collections.renameCollection });
    const field = dialog.getByLabel(t.collections.collectionName);
    await expect(field).toHaveValue('bolum-1.pdf');
    // Refused whole above 80 characters, and never cut to fit.
    await field.fill('x'.repeat(81));
    await save(dialog);
    await expect(field).toHaveValue('x'.repeat(81));
    await expect(field).toHaveAccessibleDescription(t.collections.nameErrors.too_long(81));
    await field.fill('   ');
    await save(dialog);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription(t.collections.nameErrors.empty);
    // A list may already use the name: PDF names only have to differ from other PDFs.
    await field.fill('Zor');
    await save(dialog);
    await expect(heading(page)).toHaveText('Zor');
    await page.getByRole('button', { name: t.collections.renameCollection }).click();
    await dialog.getByLabel(t.collections.collectionName).fill('Almanca A1 — Bölüm 7');
    await save(dialog);
    await expect(heading(page)).toHaveText('Almanca A1 — Bölüm 7');
    await page.reload();
    await expect(heading(page)).toHaveText('Almanca A1 — Bölüm 7');
    expect((await readTable(page, 'collections')).find((collection) => collection.id === 'g-pdf')).toMatchObject({ kind: 'pdf', sourceId: 's1', name: 'Almanca A1 — Bölüm 7' });
    expect(await Promise.all(['collectionMembers', 'sources', 'importRows'].map((table) => readTable(page, table)))).toEqual(before);
  });

  test('a word manages its lists without touching its source collection', async ({ page }) => {
    await seeded(page, '#/dictionary/apfel');
    await page.getByRole('button', { name: t.dictionary.manageLists }).click();
    const dialog = page.getByRole('dialog', { name: t.collections.listsOf('der Apfel') });
    await dialog.getByRole('checkbox', { name: 'Zor' }).uncheck();
    await dialog.getByLabel(t.collections.create).fill('Meyveler');
    await dialog.getByRole('button', { name: t.common.add }).click();
    await expect(dialog.getByRole('checkbox', { name: 'Meyveler' })).toBeChecked();
    await save(dialog);
    await expect(dialog).toBeHidden();
    await expect(main(page).getByRole('link', { name: /Meyveler/ })).toBeVisible();
    await expect(main(page).getByRole('link', { name: /^Zor/ })).toHaveCount(0);
    await expect(main(page).getByRole('link', { name: /bolum-1\.pdf/ })).toBeVisible();
  });

  test('a word deleted in another tab joins no list, and the screen says it is gone', async ({ page, context }) => {
    await seeded(page, '#/dictionary/fuss');
    await page.getByRole('button', { name: t.dictionary.manageLists }).click();
    const dialog = page.getByRole('dialog', { name: t.collections.listsOf('der Fuß') });
    await dialog.getByRole('checkbox', { name: 'Zor' }).check();
    const other = await context.newPage();
    await other.goto('./#/dictionary/fuss');
    await other.getByRole('button', { name: t.dictionary.deleteWord }).click();
    await other.getByRole('dialog').getByRole('button', { name: t.common.delete }).click();
    await expect.poll(async () => (await readTable(other, 'words')).some((word) => word.id === 'fuss')).toBe(false);
    await dialog.getByRole('button', { name: t.common.save }).click();
    await expect(heading(page)).toHaveText(t.dictionary.notFound);
    expect((await readTable(page, 'collectionMembers')).filter((member) => member.wordId === 'fuss')).toEqual([]);
  });

  test('a new word can go straight into lists', async ({ page }) => {
    await seeded(page, '#/dictionary/new');
    await fillWord(page, 'die Birne', 'armut');
    await page.getByRole('checkbox', { name: 'Zor' }).check();
    await save(page);
    await expect(heading(page)).toHaveText('die Birne');
    await expect(main(page).getByRole('link', { name: /Zor/ })).toBeVisible();
  });

  test('an empty list leads to adding words', async ({ page }) => {
    await open(page);
    await seed(page, { collections: [{ id: 'empty', kind: 'custom', name: 'Boş', position: 0, sourceId: null, createdAt: 1 }] });
    await open(page, '#/collections/empty');
    await expect(page.getByText(t.collections.emptyCollection)).toBeVisible();
    await expect(page.getByRole('button', { name: t.common.select })).toHaveCount(0);
    await page.getByRole('button', { name: t.collections.addWords }).click();
    await expect(page.getByRole('dialog')).toContainText(t.collections.allAdded);
    await page.getByRole('dialog').getByRole('link', { name: t.collections.createWord }).click();
    await expect(heading(page)).toHaveText(t.wordForm.newTitle);
    await expect(page.getByRole('checkbox', { name: 'Boş' })).toBeChecked();
  });

  test('a new word made from a list starts in that list and comes back to it', async ({ page }) => {
    await seeded(page, '#/collections/g-a');
    await page.getByRole('button', { name: t.collections.addWords }).click();
    await page.getByRole('dialog').getByRole('link', { name: t.collections.createWord }).click();
    await expect(page).toHaveURL(/#\/collections\/g-a\/new$/);
    await expect(heading(page)).toHaveText(t.wordForm.newTitle);
    // Collections stays the current section.
    await expect(page.locator('.nav-link[aria-current="true"]').first()).toContainText(t.nav.collections);
    await expect(page.getByRole('checkbox', { name: 'Zor' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: longList })).not.toBeChecked();

    // Cancelling goes back and changes nothing.
    const words = await readTable(page, 'words');
    await fillWord(page, 'die Birne', 'armut');
    await page.getByRole('link', { name: t.common.cancel }).click();
    await expect(heading(page)).toHaveText('Zor');
    expect(await readTable(page, 'words')).toEqual(words);

    await open(page, '#/collections/g-a/new');
    await fillWord(page, 'die Birne', 'armut');
    await save(page);
    await expect(heading(page)).toHaveText('Zor');
    await expect(main(page)).toContainText(t.common.words(3));
    const birne = (await readTable(page, 'words')).find((word) => word.term === 'Birne')!;
    expect((await readTable(page, 'collectionMembers')).filter((m) => m.wordId === birne.id).map((m) => m.collectionId)).toEqual(['g-a']);
  });

  test('a word that already exists joins the list instead of being made twice', async ({ page }) => {
    await seeded(page, '#/collections/g-b/new');
    const [words, cards, logs] = await Promise.all(['words', 'cards', 'reviewLogs'].map((table) => readTable(page, table)));
    await expect(page.getByRole('checkbox', { name: longList })).toBeChecked();
    await fillWord(page, 'der Fuß', 'ayak');
    await save(page);
    await expect(page.getByRole('alert')).toContainText(t.wordForm.exists);
    await page.getByRole('button', { name: t.wordForm.addToLists }).click();
    await expect(heading(page)).toHaveText(longList);
    await expect(main(page).getByRole('link', { name: /Fuß/ })).toBeVisible();
    expect(await Promise.all(['words', 'cards', 'reviewLogs'].map((table) => readTable(page, table)))).toEqual([words, cards, logs]);
    expect((await readTable(page, 'collectionMembers')).filter((m) => m.wordId === 'fuss').map((m) => m.collectionId)).toEqual(['g-b']);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`a list's selection fits 320px, much larger text and the desktop, with no detectable problems in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript((value) => localStorage.setItem('vosli.theme', value), scheme);
      await seeded(page, '#/collections/g-b');
      for (const [width, size] of [[320, '16px'], [320, '32px'], [1280, '16px']] as const) {
        await page.setViewportSize({ width, height: 700 });
        await page.evaluate((value) => (document.documentElement.style.fontSize = value), size);
        const label = `${width}px ${size}`;
        await expect(heading(page)).toHaveText(longList);
        expect(await overflowing(page), label).toEqual([]);
        await axe(page, `${label} list`);
        await page.getByRole('button', { name: t.common.select }).click();
        await page.getByRole('checkbox').first().check();
        expect(await overflowing(page), label).toEqual([]);
        await axe(page, `${label} selecting`);
        await page.getByRole('button', { name: t.common.cancel }).click();
      }
    });
  }
});

const toReview = async (page: Page, text: string) => {
  await page.getByLabel(t.import.pasteLabel).fill(text);
  await page.getByRole('button', { name: t.import.next }).click();
  await expect(heading(page)).toHaveText(t.import.reviewTitle);
};

const asCsv = (name: string, text: string | Buffer) => ({ name, mimeType: 'text/csv', buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) });
const rows = (page: Page) => page.getByTestId('review-row');
const commitButton = (page: Page) => page.getByRole('button', { name: label(anyCount(t.import.commit)) });

async function commit(page: Page) {
  await commitButton(page).click();
  await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
  await expect(heading(page)).toHaveText(t.import.doneTitle);
}

test.describe('paste import', () => {
  test('previews, saves on confirmation, and summarizes', { tag: '@smoke' }, async ({ page }) => {
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma, alma\nessen = yemek yemek\ndas Essen\tyemek\ndie Größe: boy');
    await expect(page.getByRole('radio', { name: t.import.filterAll })).toBeChecked();
    await expect(rows(page)).toHaveCount(4);
    await expect(rows(page).first()).toContainText(t.import.status.new);
    expect(await readTable(page, 'words')).toEqual([]);

    await commitButton(page).click();
    const dialog = page.getByRole('dialog', { name: t.import.confirmTitle(4) });
    await dialog.getByRole('button', { name: t.common.cancel }).click();
    await expect(dialog).toBeHidden();
    expect(await readTable(page, 'words')).toEqual([]);

    await commit(page);
    await expect(page.getByTestId('summary-created')).toHaveText('4');
    const words = await readTable(page, 'words');
    expect(words.map((word) => word.identityKey).sort()).toEqual(['Apfel|der', 'Essen|das', 'Größe|die', 'essen|']);
    expect(await readTable(page, 'sources')).toMatchObject([{ fileName: '' }]);
    expect((await readTable(page, 'importRows')).length).toBe(4);

    await page.getByRole('link', { name: t.import.toDictionary }).click();
    await page.getByRole('link', { name: /der Apfel/ }).click();
    await expect(main(page)).toContainText(t.dictionary.pastedSource);
  });

  test('blocks saving until an incomplete row is corrected, inline', async ({ page }) => {
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma\nessen');
    await expect(page.getByRole('radio', { name: label(escapeRe(t.import.filterProblems)) })).toBeChecked();
    await expect(rows(page)).toHaveCount(1);
    await expect(commitButton(page)).toBeDisabled();
    await expect(page.getByText(t.import.waiting(1))).toBeVisible();

    const turkish = rows(page).getByRole('textbox', { name: t.lang.de.meaning, exact: true });
    await turkish.pressSequentially('yemek yemek');
    // The row being fixed stays in place and the field keeps focus while the problem goes away.
    await expect(turkish).toBeFocused();
    await expect(turkish).toHaveValue('yemek yemek');
    await expect(rows(page)).toHaveCount(1);
    await expect(commitButton(page)).toBeEnabled();
    await commit(page);
    await expect(page.getByTestId('summary-created')).toHaveText('2');
  });

  test('excluded rows are not saved and appear in the summary', async ({ page }) => {
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma\nessen\nFuß');
    await page.getByRole('button', { name: t.import.excludeProblems }).click();
    await expect(rows(page)).toHaveCount(3);
    await commit(page);
    await expect(page.getByTestId('summary-created')).toHaveText('1');
    await expect(page.getByTestId('summary-invalid')).toHaveText('2');
    await expect(page.getByTestId('summary-rows')).toHaveText('3');
    expect((await readTable(page, 'words')).length).toBe(1);
  });

  test('sorts repeats and matches with stored words', async ({ page }) => {
    await open(page);
    await seed(page);
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma\ndie Birne - armut\ndie Birne - armut\nder Fuß - ayak, taban');
    await expect(rows(page).nth(0)).toContainText(t.import.status.existing);
    await expect(rows(page).nth(1)).toContainText(t.import.status.new);
    await expect(rows(page).nth(2)).toContainText(t.import.status.repeat);
    await expect(rows(page).nth(3)).toContainText(t.import.status.meaning);
    await expect(rows(page).nth(3)).toContainText('taban');
    const [cards, logs] = [await readTable(page, 'cards'), await readTable(page, 'reviewLogs')];
    await commit(page);
    await expect(page.getByTestId('summary-created')).toHaveText('1');
    await expect(page.getByTestId('summary-existing')).toHaveText('2');
    await expect(page.getByTestId('summary-repeats')).toHaveText('1');
    await expect(page.getByTestId('summary-linked')).toHaveText('2');
    await expect(page.getByTestId('summary-rows')).toHaveText('4');
    await expect(page.getByTestId('summary-meanings')).toHaveText('1');
    const words = await readTable(page, 'words');
    expect(words.filter((word) => word.term === 'Birne').length).toBe(1);
    expect(words.find((word) => word.id === 'fuss')?.meanings).toEqual(['ayak', 'taban']);
    expect(await readTable(page, 'cards')).toEqual(cards);
    expect(await readTable(page, 'reviewLogs')).toEqual(logs);
  });

  test('asks about ambiguous rows and applies the answer', async ({ page }) => {
    await open(page);
    await seed(page);
    await open(page, '#/import');
    await toReview(page, 'die See - deniz\nder See - deniz\nApfel - elma');
    await expect(rows(page)).toHaveCount(3);
    await expect(commitButton(page)).toBeDisabled();
    await expect(rows(page).nth(0)).toContainText(t.import.reasons.article);
    await expect(rows(page).nth(1)).toContainText(t.import.reasons.meaning);
    await expect(rows(page).nth(2)).toContainText(t.import.reasons.article_missing);
    await rows(page).nth(0).getByLabel(t.import.choiceLabel).selectOption({ label: t.import.keepSeparate });
    await rows(page).nth(1).getByLabel(t.import.choiceLabel).selectOption({ value: 'see' });
    await rows(page).nth(2).getByLabel(t.import.choiceLabel).selectOption({ value: 'apfel' });
    await expect(commitButton(page)).toBeEnabled();
    await commit(page);
    const words = await readTable(page, 'words');
    expect(words.filter((word) => word.term === 'See').map((word) => word.article).sort()).toEqual(['der', 'die']);
    expect(words.find((word) => word.id === 'see')?.meanings).toEqual(['göl', 'deniz']);
    expect(words.filter((word) => word.term === 'Apfel').length).toBe(1);
  });

  test('correcting a row re-checks it', async ({ page }) => {
    await open(page);
    await seed(page);
    await open(page, '#/import');
    await toReview(page, 'der Birne - armut');
    await rows(page).getByRole('button', { name: t.import.editRow('der Birne') }).click();
    await rows(page).getByLabel(t.import.articleField).selectOption('die');
    await expect(rows(page)).toContainText('die Birne');
    await rows(page).getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('Apfel');
    await rows(page).getByLabel(t.import.articleField).selectOption('der');
    await rows(page).getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill('elma');
    await expect(rows(page)).toContainText(t.import.status.existing);
  });

  test('adds an import to a new list, without disturbing source collections', async ({ page }) => {
    await open(page);
    await seed(page);
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma\ndie Birne - armut');
    await page.getByLabel(t.import.target, { exact: true }).selectOption(t.import.targetNew);
    await page.getByLabel(t.import.targetName).fill('Zor');
    await commitButton(page).click();
    await page.getByRole('dialog').getByRole('button', { name: t.common.save }).click();
    await expect(page.getByText(t.collections.nameErrors.taken)).toBeVisible();
    expect((await readTable(page, 'words')).length).toBe(5);

    await page.getByLabel(t.import.targetName).fill('Meyveler');
    await commit(page);
    await page.getByRole('link', { name: t.import.toCollection }).click();
    await expect(heading(page)).toHaveText('Meyveler');
    await expect(main(page)).toContainText(t.common.words(2));
    expect((await readTable(page, 'collectionMembers')).find((m) => m.collectionId === 'g-pdf')).toEqual({ collectionId: 'g-pdf', wordId: 'apfel', addedAt: 1 });
  });

  test('leaving the screen keeps the review in progress', async ({ page }) => {
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma');
    await page.getByRole('navigation', { name: t.mainNav }).getByRole('link', { name: t.nav.dictionary }).click();
    await page.goBack();
    await expect(heading(page)).toHaveText(t.import.reviewTitle);
    await expect(rows(page)).toHaveCount(1);
  });
});

test.describe('CSV import', () => {
  test('reads quotes, delimiters and special letters from a file with headers', async ({ page }) => {
    await open(page, '#/import');
    await page.locator('input[type=file]').setInputFiles(asCsv('liste.csv', '﻿Almanca;Artikel;Türkçe;Çoğul\r\nGröße;die;"boy; büyüklük";Größen\r\n"Fuß";der;ayak;Füße\r\n'));
    await expect(heading(page)).toHaveText(t.import.reviewTitle);
    await expect(rows(page)).toHaveCount(2);
    await commit(page);
    const words = await readTable(page, 'words');
    expect(words.find((word) => word.term === 'Größe')).toMatchObject({ article: 'die', plural: 'Größen', meanings: ['boy', 'büyüklük'] });
    expect(await readTable(page, 'sources')).toMatchObject([{ fileName: 'liste.csv' }]);
  });

  test('asks for columns when it cannot tell them apart, and lets them be changed later', async ({ page }) => {
    await open(page, '#/import');
    await page.locator('input[type=file]').setInputFiles(asCsv('tablo.csv', 'x,Apfel,elma,y\nx,Birne,armut,y\n'));
    await expect(heading(page)).toHaveText(t.import.mapTitle);
    await page.getByLabel(t.import.column(1)).selectOption('ignore');
    await page.getByLabel(t.import.column(2)).selectOption('ignore');
    await expect(page.getByRole('button', { name: t.import.next })).toBeDisabled();
    await expect(page.getByText(t.lang.de.mapHint)).toBeVisible();
    await page.getByLabel(t.import.column(2)).selectOption('term');
    await page.getByLabel(t.import.column(3)).selectOption('meaning');
    await page.getByRole('button', { name: t.import.next }).click();
    await expect(rows(page).first()).toContainText('Apfel');
    await expect(rows(page).first()).toContainText('elma');
    await page.getByRole('button', { name: t.import.changeColumns }).click();
    await expect(heading(page)).toHaveText(t.import.mapTitle);
    await expect(page.getByLabel(t.import.column(2))).toHaveValue('term');
  });

  test('reads a Windows-1254 file without damaging Turkish letters', async ({ page }) => {
    await open(page, '#/import');
    await page.locator('input[type=file]').setInputFiles(asCsv('excel.csv', Buffer.from([0x46, 0x75, 0xdf, 0x3b, 0xfd, 0xfe, 0x0a, 0x45, 0x69, 0x73, 0x3b, 0x62, 0x7a])));
    await expect(rows(page).first()).toContainText('Fuß');
    await expect(rows(page).first()).toContainText('ış');
  });

  test('refuses an oversized or empty file with a plain message', async ({ page }) => {
    await open(page, '#/import');
    await page.locator('input[type=file]').setInputFiles(asCsv('kocaman.csv', Buffer.alloc(5 * 1024 * 1024 + 1, 'a')));
    await expect(page.getByText(t.import.fileTooLarge)).toBeVisible();
    await page.locator('input[type=file]').setInputFiles(asCsv('bos.csv', '\n\n'));
    await expect(page.getByText(t.import.nothingFound)).toBeVisible();
    await expect(heading(page)).toHaveText(t.import.title);
  });

  test('asks before discarding corrections, and only then', async ({ page }) => {
    await open(page, '#/import');
    await toReview(page, 'der Apfel - elma\ndie Birne - armut');
    const cancel = page.getByRole('button', { name: t.common.cancel });
    await cancel.click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(heading(page)).toHaveText(t.import.title);

    await toReview(page, 'der Apfel - elma\ndie Birne - armut');
    await rows(page).first().getByRole('button', { name: label(anyText(t.import.editRow)) }).click();
    const german = rows(page).first().getByRole('textbox', { name: t.lang.de.word, exact: true });
    await german.fill('Äpfel');
    await cancel.click();
    const dialog = page.getByRole('dialog', { name: t.import.discardTitle });
    await expect(dialog).toContainText(t.import.discardBody(1));

    // Keyboard: focus starts on the safe choice and Escape stays in the review.
    await expect(dialog.getByRole('button', { name: t.import.keepEditing })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(german).toHaveValue('Äpfel');

    // Undoing the change means there is nothing left to lose.
    await german.fill('Apfel');
    await cancel.click();
    await expect(heading(page)).toHaveText(t.import.title);

    await toReview(page, 'der Apfel - elma\ndie Birne - armut');
    await rows(page).first().getByRole('checkbox').uncheck();
    await cancel.click();
    await page.getByRole('dialog').getByRole('button', { name: t.import.discard }).click();
    await expect(heading(page)).toHaveText(t.import.title);
    expect(await readTable(page, 'words')).toEqual([]);
  });

  test('changing columns asks first when rows were corrected', async ({ page }) => {
    await open(page, '#/import');
    await page.locator('input[type=file]').setInputFiles(asCsv('liste.csv', 'Almanca,Türkçe\nApfel,elma\nBirne,armut\n'));
    await rows(page).first().getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: t.import.changeColumns }).click();
    const dialog = page.getByRole('dialog', { name: t.import.discardTitle });
    await dialog.getByRole('button', { name: t.import.keepEditing }).click();
    await expect(rows(page).first().getByRole('checkbox')).not.toBeChecked();
    await page.getByRole('button', { name: t.import.changeColumns }).click();
    await dialog.getByRole('button', { name: t.import.discard }).click();
    await expect(heading(page)).toHaveText(t.import.mapTitle);
  });

  test('a row with one comma too many keeps every meaning and asks for a look', async ({ page }) => {
    await open(page, '#/import');
    await page.locator('input[type=file]').setInputFiles(asCsv('virgul.csv', 'Deutsch,Türkçe\nder Apfel,elma\ndas Haus,ev,konut\nder Baum,ağaç\n'));
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('ev, konut');
    await rows(page).first().getByRole('button', { name: label(anyCount((n) => t.import.warningLabel('', n))) }).click();
    await expect(page.getByText(t.import.warnings.merged_cells)).toBeVisible();
    await commit(page);
    expect((await readTable(page, 'words')).find((word) => word.term === 'Haus')).toMatchObject({ meanings: ['ev', 'konut'] });
  });

  test('takes 5,000 entries with a header, and one more only when it is a header', async ({ page }) => {
    const entries = (count: number) => Array.from({ length: count }, (_, index) => `Wort${index},anlam${index}`).join('\n');
    const input = page.locator('input[type=file]');
    await open(page, '#/import');
    await input.setInputFiles(asCsv('cok.csv', `Deutsch,Türkçe\n${entries(5001)}`));
    await expect(page.getByText(t.import.tooManyRows(5000))).toBeVisible();
    await input.setInputFiles(asCsv('tam.csv', `Deutsch,Türkçe\n${entries(5000)}`));
    await expect(heading(page)).toHaveText(t.import.reviewTitle);
    await page.getByRole('button', { name: t.common.cancel }).click();
    await input.setInputFiles(asCsv('belirsiz.csv', `x,y,z\n${entries(5000).replaceAll(/$/gmu, ',?')}`));
    await expect(heading(page)).toHaveText(t.import.mapTitle);
    await expect(page.getByRole('button', { name: t.import.next })).toBeDisabled();
    await page.getByLabel(t.import.hasHeader).check();
    await expect(page.getByRole('button', { name: t.import.next })).toBeEnabled();
  });

  test('importing the same file twice creates nothing new', async ({ page }) => {
    await open(page, '#/import');
    const file = asCsv('liste.csv', 'Apfel,elma\nBirne,armut\n');
    await page.locator('input[type=file]').setInputFiles(file);
    await commit(page);
    await page.getByRole('button', { name: t.import.another }).click();
    await page.locator('input[type=file]').setInputFiles(file);
    await commit(page);
    await expect(page.getByTestId('summary-created')).toHaveText('0');
    await expect(page.getByTestId('summary-existing')).toHaveText('2');
    await expect(page.getByTestId('summary-linked')).toHaveText('0');
    expect((await readTable(page, 'words')).length).toBe(2);
    expect((await readTable(page, 'sources')).length).toBe(1);
    expect((await readTable(page, 'importRows')).length).toBe(2);
  });
});

test.describe('backup of collections, sources and warnings', () => {
  test.skip(({ isMobile }) => isMobile, 'Downloads differ on mobile emulation; covered on desktop and by unit tests');

  test('a downloaded backup restores favorites, lists, sources and history through the interface', async ({ page }) => {
    await open(page);
    await seed(page, withIdsIn(LIBRARY));
    await open(page, '#/import');
    await toReview(page, 'die Birne - armut');
    await page.getByLabel(t.import.target, { exact: true }).selectOption({ label: 'Zor' });
    await commit(page);
    await page.goto('./#/settings');
    const tables = ['words', 'cards', 'reviewLogs', 'collections', 'collectionMembers', 'sources', 'importRows'];
    const sorted = (rows: Record<string, unknown>[]) => rows.map((row) => JSON.stringify(row)).sort();
    const before = (await Promise.all(tables.map((table) => readTable(page, table)))).map(sorted);

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t.settings.download }).click()]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);

    await seed(page, { words: [makeWord('later', 'Später', null, ['sonra'])] });
    await page.locator('input[type=file]').setInputFiles({ name: 'y.json', mimeType: 'application/json', buffer: Buffer.concat(chunks) });
    await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: t.restore.confirm }).click()]);
    await expect(page.getByRole('status').filter({ hasText: t.restore.done })).toBeVisible();

    expect((await Promise.all(tables.map((table) => readTable(page, table)))).map(sorted)).toEqual(before);
    await open(page, `#/dictionary/${uuid('apfel')}`);
    await expect(page.getByRole('button', { name: t.dictionary.favoriteOff })).toBeVisible();
    await expect(main(page)).toContainText('bolum-1.pdf');
  });
});

test.describe('keyboard and focus', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop keyboard only');

  test('Enter saves the form, and Escape closes dialogs and returns focus', async ({ page }) => {
    await seeded(page, '#/dictionary/apfel');
    const opener = page.getByRole('button', { name: t.dictionary.deleteWord });
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();

    await page.goto('./#/dictionary/new');
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('die Birne');
    await page.getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill('armut');
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('die Birne');
  });

  test('typing der Apfel selects the article when leaving the field', async ({ page }) => {
    await open(page, '#/dictionary/new');
    const german = page.getByRole('textbox', { name: t.lang.de.word, exact: true });
    await german.fill('der Apfel');
    await german.blur();
    await expect(page.getByRole('radio', { name: 'der', exact: true })).toBeChecked();
    await expect(german).toHaveValue('Apfel');
  });

  test('checkboxes in the word picker work from the keyboard', async ({ page }) => {
    await seeded(page, '#/collections/g-b');
    await page.getByRole('button', { name: t.collections.addWords }).click();
    const box = page.getByRole('dialog').getByRole('checkbox').first();
    await box.focus();
    await page.keyboard.press('Space');
    await expect(box).toBeChecked();
  });
});

test.describe('layout and accessibility', () => {
  const LONG = {
    ...LIBRARY,
    words: [...LIBRARY.words, ...Array.from({ length: 30 }, (_, i) => makeWord(`z${i}`, `Zzz${i}`, null, ['çeviri']))],
  };
  const LONG_PASTE = `die ${longLemma} - ${longMeaning}\nessen\ndie See - deniz\nder Apfel - elma, alma`;

  const walk = async (page: Page, check: (label: string) => Promise<void>) => {
    for (const route of ['#/dictionary', '#/dictionary/new', '#/dictionary/long', '#/dictionary/long/edit', '#/dictionary/apfel', '#/collections', '#/collections/g-b', '#/collections/g-a', '#/import']) {
      await open(page, route);
      await check(route);
    }
    await open(page, '#/dictionary/apfel');
    await page.getByRole('button', { name: t.dictionary.manageLists }).click();
    await check('lists dialog');
    await open(page, '#/dictionary/apfel');
    await page.getByRole('button', { name: t.dictionary.deleteWord }).click();
    await check('delete dialog');
    await open(page, '#/collections/g-b');
    await page.getByRole('button', { name: t.collections.addWords }).click();
    await check('word picker');
    await open(page, '#/dictionary/new');
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('die See');
    await page.getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill('deniz');
    await save(page);
    await check('word conflict');
    await open(page, '#/import');
    await toReview(page, LONG_PASTE);
    await check('review problems');
    await page.getByRole('radio', { name: t.import.filterAll }).check();
    await page.getByLabel(t.import.target, { exact: true }).selectOption(t.import.targetNew);
    await check('review all');
    await page.getByRole('button', { name: t.common.cancel }).first().click();
    await page.locator('input[type=file]').setInputFiles(asCsv('kocaman uzun dosya adı 2026 kopya son hali.csv', 'a,b,c,d\n1,2,3,4\n'));
    await expect(heading(page)).toHaveText(t.import.mapTitle);
    await check('column mapping');
    await page.getByRole('button', { name: t.import.back }).click();
    await toReview(page, 'die Birne - armut');
    await commit(page);
    await check('import summary');
  };

  for (const [width, height, rootPx] of [[320, 568, 16], [320, 568, 24], [390, 844, 32], [768, 1024, 16], [1280, 800, 16]] as const) {
    test(`everything fits at ${width}x${height}, ${rootPx}px text, with long data`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'Sizes are set directly');
      test.slow();
      await page.setViewportSize({ width, height });
      await setTextSize(page, rootPx);
      await open(page);
      await seed(page, LONG);
      await walk(page, async (label) => {
        expect(await overflowing(page), label).toEqual([]);
        expect(await sidewaysScroll(page), label).toBeLessThanOrEqual(0);
      });
    });
  }

  test('new controls meet the 44px touch target on a phone', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Size is set directly');
    await page.setViewportSize({ width: 360, height: 800 });
    await open(page);
    await seed(page, LONG);
    const tall = (selector: string) => page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height).filter((height) => height > 0));
    const SELECTOR = 'main .btn, main .icon-btn, main .row-press, main .check-row, main .field, main .link-btn, main .review-check, main .segmented span, dialog .btn, dialog .check-row, dialog .field';
    for (const route of ['#/dictionary', '#/dictionary/new', '#/dictionary/apfel', '#/collections/g-a', '#/import']) {
      await open(page, route);
      for (const height of await tall(SELECTOR)) expect(height, route).toBeGreaterThanOrEqual(44);
    }
    await open(page, '#/import');
    await toReview(page, 'essen\nder See - deniz');
    for (const height of await tall(SELECTOR)) expect(height, 'review').toBeGreaterThanOrEqual(44);
    await open(page, '#/collections/g-b');
    await page.getByRole('button', { name: t.collections.addWords }).click();
    for (const height of await tall(SELECTOR)) expect(height, 'picker').toBeGreaterThanOrEqual(44);
  });

  test('headings and controls hold their shape on a phone', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Size is set directly');
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await seed(page, LONG);

    // The header buttons must not squeeze a title into breaking mid-word.
    await open(page, '#/collections');
    const line = await heading(page).evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await heading(page).boundingBox())!.height).toBeLessThanOrEqual(line + 1);

    // The article control is one row of choices, not a block stretched to fill its column.
    await open(page, '#/dictionary/new');
    const articleBox = (await page.locator('main .segmented-full').boundingBox())!;
    expect(articleBox.height).toBeLessThan(60);
    expect(articleBox.width).toBeGreaterThan(300);

    // A conflict panel lands fully above the tab bar.
    await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('die See');
    await page.getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill('deniz');
    await save(page);
    await expect(page.getByRole('alert')).toBeFocused();
    await settled(page);
    const panel = (await page.getByRole('alert').boundingBox())!;
    const nav = (await page.getByRole('navigation', { name: t.mainNav }).boundingBox())!;
    expect(panel.y + panel.height).toBeLessThanOrEqual(nav.y);

    // The picker's action stays on one line.
    await open(page, '#/collections/g-b');
    await page.getByRole('button', { name: t.collections.addWords }).click();
    const action = page.getByRole('button', { name: t.collections.addSelected(0) });
    expect((await action.boundingBox())!.height).toBeLessThanOrEqual(48);
  });

  test('inputs never trigger the iOS zoom', async ({ page }) => {
    await open(page);
    await seed(page, LONG);
    for (const route of ['#/dictionary/new', '#/import']) {
      await open(page, route);
      for (const size of await page.locator('main input:not([type=checkbox]):not([type=radio]):not([type=file]), main textarea, main select').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)))) expect(size).toBeGreaterThanOrEqual(16);
    }
    await open(page, '#/import');
    await toReview(page, 'essen\nder See - deniz');
    for (const size of await page.locator('main input:not([type=checkbox]):not([type=radio]), main select').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)))) expect(size).toBeGreaterThanOrEqual(16);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`every new state has no detectable accessibility problems in ${scheme}`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'One viewport is enough for structure and contrast');
      test.slow();
      await page.emulateMedia({ colorScheme: scheme });
      await open(page);
      await seed(page);
      await walk(page, (label) => axe(page, label));
    });
  }
});

for (const [locale, strings] of Object.entries({ en, tr, de })) {
  test(`every label for a collection fits a narrow phone and enlarged text, ${locale}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('vosli.locale', value), locale);
    await seeded(page, '#/collections');
    const fits = (screen: string) =>
      atEachSize(page, [[320, 640], [320, 640, 32], [390, 844], [1280, 800]], async (size) => {
        expect(await sidewaysScroll(page), `${screen}, ${size}`).toBeLessThanOrEqual(0);
        expect(await overflowing(page), `${screen}, ${size}`).toEqual([]);
      });

    await expect(main(page).locator('.list-label')).toHaveText([strings.collections.kinds.pdf, strings.collections.kinds.custom]);
    await fits('overview');
    await main(page).getByRole('button', { name: strings.collections.create }).click();
    await expect(page.getByRole('dialog').getByLabel(strings.collections.collectionName)).toBeVisible();
    await fits('new collection');

    await open(page, '#/collections/g-a');
    await expect(page.getByRole('button', { name: strings.collections.deleteCollection })).toBeVisible();
    await fits('one collection');
    await page.getByRole('button', { name: strings.common.select }).click();
    await page.getByRole('button', { name: strings.common.selectAll }).click();
    await expect(page.getByRole('button', { name: strings.collections.removeSelected })).toBeVisible();
    await fits('taking words out');

    await open(page, '#/dictionary/fuss');
    await page.getByRole('button', { name: strings.dictionary.manageLists }).click();
    await expect(page.getByRole('dialog', { name: strings.collections.listsOf('der Fuß') })).toBeVisible();
    await fits('collections of a word');

    await open(page, '#/collections/g-a/new');
    await page.getByRole('textbox', { name: strings.lang.de.word, exact: true }).fill('der Fuß');
    await page.getByRole('textbox', { name: strings.lang.de.meaning, exact: true }).fill('ayak');
    await page.getByRole('button', { name: strings.common.save, exact: true }).click();
    await expect(page.getByRole('button', { name: strings.wordForm.addToLists })).toBeVisible();
    await fits('a word that exists');

    await open(page, '#/import');
    await main(page).getByRole('textbox').fill('die Birne - armut');
    await main(page).getByRole('button', { name: strings.import.next }).click();
    await page.getByLabel(strings.import.target, { exact: true }).selectOption(strings.import.targetNew);
    await expect(page.getByLabel(strings.import.targetName)).toBeVisible();
    await fits('import');
  });
}
