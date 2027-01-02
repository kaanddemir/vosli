import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, meetNewWords, settleInGerman, test as base } from '../../../e2e/fixtures';
import { readLibrary, readTable } from '../../../e2e/library';
import { SYNC_TABLES, SYNCED_SETTINGS, keyOf } from '../../../src/data/sync/records';
import { en } from '../../../src/i18n/en';
import { call, dumpOf } from '../http';
import { admin, tokenOf, type Local } from '../local';
import { Gate } from './gate';

/**
 * Whole devices, each a browser profile of its own, share accounts in a real PostgreSQL. Only Google and the sign-in
 * service are imitated (gate.ts). Accounts and words are made up for each test.
 */
const t = en.account;
const local = JSON.parse(process.env.VOSLI_LOCAL!) as Local;

// Requests of a page with a service worker pass by the gate in WebKit and would reach the real project.
const test = base.extend<{ gate: Gate; device: (serviceWorkers?: 'allow' | 'block') => Promise<Page> }>({
  serviceWorkers: 'block',
  gate: async ({}, use) => {
    const gate = new Gate(local);
    gate.person = ANNA;
    await use(gate);
  },
  // Another device: nothing is shared with the first but the account.
  device: async ({ browser, contextOptions, gate }, use) => {
    const open: BrowserContext[] = [];
    await use(async (serviceWorkers = 'block') => {
      const context = await (browser as Browser).newContext({ ...contextOptions, serviceWorkers });
      open.push(context);
      await settleInGerman(context);
      await gate.open(context);
      const page = await context.newPage();
      await page.goto('./');
      return page;
    });
    for (const context of open) await context.close();
  },
});
const [ANNA, BEN] = ['anna@example.test', 'ben@example.test'];

const terms = async (page: Page) => (await readTable<{ term: string }>(page, 'words')).map(({ term }) => term).sort();
const idOf = async (page: Page, term: string) => (await readTable<{ id: string; term: string }>(page, 'words')).find((word) => word.term === term)!.id;
const session = (page: Page) => page.evaluate(() => localStorage.getItem('vosli.account'));
const status = (page: Page) => page.getByTestId('sync-status');
const account = (page: Page) => page.goto('./#/settings/account');
const google = (page: Page) => page.getByRole('button', { name: t.google });

async function signIn(page: Page, gate: Gate, person: string) {
  gate.person = person;
  await page.goto('./#/sign-in');
  await google(page).click();
  await expect(page.getByText(person)).toBeVisible();
}
async function sync(page: Page) {
  await account(page);
  await expect(status(page)).toHaveText(t.status.done);
  await page.getByRole('button', { name: t.now }).click();
  await expect(status(page)).toHaveText(t.status.done);
  await expect(page.getByTestId('unsent')).toHaveCount(0);
}
async function add(page: Page, term: string, meaning = 'anlam') {
  await page.goto('./#/dictionary/new');
  await page.getByRole('textbox', { name: en.lang.de.word, exact: true }).fill(term);
  await page.getByRole('textbox', { name: en.lang.de.meaning, exact: true }).fill(meaning);
  await page.getByRole('button', { name: en.common.save, exact: true }).click();
  await expect.poll(() => terms(page)).toContain(term);
}
async function edit(page: Page, term: string, meaning: string) {
  await page.goto(`./#/dictionary/${await idOf(page, term)}/edit`);
  await page.getByRole('textbox', { name: en.lang.de.meaning, exact: true }).fill(meaning);
  await page.getByRole('button', { name: en.common.save, exact: true }).click();
  await expect.poll(async () => (await readTable<{ meanings: string[] }>(page, 'words')).flatMap(({ meanings }) => meanings)).toContain(meaning);
}
async function favorite(page: Page, term: string) {
  await page.goto(`./#/dictionary/${await idOf(page, term)}`);
  await page.getByRole('button', { name: en.dictionary.favoriteOn }).click();
  await expect(page.getByRole('button', { name: en.dictionary.favoriteOff })).toBeVisible();
}
async function remove(page: Page, term: string) {
  await page.goto(`./#/dictionary/${await idOf(page, term)}`);
  await page.getByRole('button', { name: en.dictionary.deleteWord }).click();
  await page.getByRole('dialog').getByRole('button', { name: en.common.delete }).click();
  await expect.poll(() => terms(page)).not.toContain(term);
}
/** Answers one word in Smart Review. */
async function review(page: Page) {
  const before = (await readTable(page, 'reviewLogs')).length;
  await page.goto('./#/review');
  await meetNewWords(page);
  await page.getByLabel(en.practice.answerLabel).fill('anlam');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('practice-feedback')).toBeVisible();
  await page.getByTestId('practice-action').click();
  await expect.poll(async () => (await readTable(page, 'reviewLogs')).length).toBe(before + 1);
}
/** What a device holds that belongs to the account, by table and key. */
async function shared(page: Page): Promise<Record<string, unknown>> {
  const library = await readLibrary(page);
  return Object.fromEntries(SYNC_TABLES.flatMap((table) => library[table]!.filter((row) => table !== 'meta' || SYNCED_SETTINGS.has((row as { key: string }).key)).map((row) => [`${table}/${keyOf(table, row as never)}`, row])));
}
const stored = async (gate: Gate, person: string) => Object.fromEntries(await dumpOf(local, gate.idOf(person)));
/** Every device and the database hold the same, down to the last field. */
async function expectSame(gate: Gate, person: string, ...pages: Page[]) {
  const held = await stored(gate, person);
  for (const page of pages) expect(await shared(page)).toEqual(held);
}

test('two devices exchange words, edits, favorites, answers and deletions both ways', async ({ gate, device }) => {
  const [phone, laptop] = [await device(), await device()];
  await signIn(phone, gate, ANNA);
  await add(phone, 'danke');
  await sync(phone);
  await signIn(laptop, gate, ANNA);
  await sync(laptop);
  expect(await terms(laptop)).toEqual(['danke']);

  await add(laptop, 'bitte');
  await review(laptop);
  await sync(laptop);
  await sync(phone);
  expect((await readTable(phone, 'reviewLogs')).length).toBe(1);
  await expectSame(gate, ANNA, phone, laptop);

  await edit(phone, 'danke', 'teşekkürler');
  await favorite(phone, 'bitte');
  await sync(phone);
  await sync(laptop);
  await expectSame(gate, ANNA, phone, laptop);
  await remove(laptop, 'danke');
  await sync(laptop);
  await sync(phone);
  expect(await terms(phone)).toEqual(['bitte']);
  await expectSame(gate, ANNA, phone, laptop);
});

test('three devices that changed the same word while apart end with the same, and nothing added is lost', async ({ gate, device }) => {
  const pages = [await device(), await device(), await device()];
  await signIn(pages[0]!, gate, ANNA);
  await add(pages[0]!, 'Bank', 'banka');
  await sync(pages[0]!);
  for (const page of pages.slice(1)) {
    await signIn(page, gate, ANNA);
    await sync(page);
  }
  for (const page of pages) await page.context().setOffline(true);
  await edit(pages[0]!, 'Bank', 'para kurumu');
  await favorite(pages[1]!, 'Bank');
  await add(pages[1]!, 'eins');
  await add(pages[2]!, 'zwei');
  for (const page of pages) await page.context().setOffline(false);
  for (const page of [...pages, ...pages]) await sync(page);
  expect(await terms(pages[0]!)).toEqual(['Bank', 'eins', 'zwei']);
  const [bank] = (await readTable<{ term: string; meanings: string[]; favoritedAt: number | null }>(pages[2]!, 'words')).filter(({ term }) => term === 'Bank');
  expect(bank).toMatchObject({ meanings: ['para kurumu'], favoritedAt: expect.any(Number) });
  await expectSame(gate, ANNA, ...pages);
});

test('accounts on one device stay apart, and the database opens none for the other', async ({ gate, device }) => {
  const [page, elsewhere] = [await device(), await device()];
  await signIn(elsewhere, gate, BEN);
  await add(elsewhere, 'bens');
  await sync(elsewhere);
  await signIn(page, gate, ANNA);
  await add(page, 'annas');
  await sync(page);
  const annas = await stored(gate, ANNA);

  // Another person signs in without the words: this device starts over with theirs.
  gate.person = BEN;
  await page.getByRole('button', { name: t.switch }).click();
  const dialog = page.getByRole('dialog', { name: t.switchTitle });
  await dialog.getByRole('radio', { name: t.removeWords }).check();
  await dialog.getByRole('button', { name: t.switchConfirm }).click();
  await google(page).click();
  await expect(page.getByText(BEN)).toBeVisible();
  await expect.poll(() => terms(page)).toEqual(['bens']);
  await sync(page);
  await expectSame(gate, BEN, page, elsewhere);
  expect(await stored(gate, ANNA)).toEqual(annas);

  // And back, with the words kept: nothing goes over before a choice.
  gate.person = ANNA;
  await page.getByRole('button', { name: t.switch }).click();
  await dialog.getByRole('button', { name: t.switchConfirm }).click();
  await google(page).click();
  const both = page.getByRole('dialog', { name: t.bothTitle });
  await expect(both).toBeVisible();
  expect(await stored(gate, ANNA)).toEqual(annas);
  await both.getByRole('radio', { name: t.replace }).check();
  const download = page.waitForEvent('download');
  await both.getByRole('button', { name: en.welcome.continue }).click();
  await download;
  await sync(page);
  expect(await terms(page)).toEqual(['annas']);
  await expectSame(gate, ANNA, page);
  expect(Object.values(await stored(gate, BEN))).toMatchObject([{ term: 'bens' }]);

  // The same session asks the database for a table directly, past the app.
  const token = tokenOf(gate.idOf(BEN));
  for (const path of ['words', `words?user_id=eq.${gate.idOf(ANNA)}`, 'usage']) expect((await fetch(`${local.url}/${path}`, { headers: { authorization: `Bearer ${token}` } })).status).toBeGreaterThanOrEqual(401);
  const pulled = await (await call({ url: local.url, token }, 'pull', JSON.stringify({ format: 1, after: 0, user_id: gate.idOf(ANNA) }))).text();
  expect(pulled).not.toContain('annas');
});

test('a session that runs out is renewed, by its own clock or when the database refuses it', async ({ gate, device }) => {
  const page = await device();
  gate.life = 50;
  await signIn(page, gate, ANNA);
  await add(page, 'eins');
  await sync(page);
  expect(gate.renewals).toBeGreaterThan(0);
  expect(gate.calls.filter(({ status }) => status !== 200)).toEqual([]);

  // A token the app takes for good, but the database's clock says otherwise.
  gate.late = 1;
  await sync(page);
  expect(gate.calls.filter(({ status }) => status === 401)).toHaveLength(1);
  // If even the renewed one is refused, the learner is asked, and nothing here is lost.
  gate.late = 99;
  const before = gate.calls.length;
  await add(page, 'zwei');
  await account(page);
  await expect(status(page)).toHaveText(t.status.expired);
  expect(gate.calls.slice(before).map(({ status }) => status)).toEqual([401, 401]);
  expect(await terms(page)).toEqual(['eins', 'zwei']);
  gate.late = 0;
  gate.life = 3600;
  await page.getByRole('button', { name: t.signInAgain }).click();
  await google(page).click();
  await expect(status(page)).toHaveText(t.status.done);
  await sync(page);
  await expectSame(gate, ANNA, page);

  gate.end(ANNA);
  await page.evaluate(() => localStorage.setItem('vosli.account', JSON.stringify({ ...JSON.parse(localStorage.getItem('vosli.account')!), expiresAt: 0 })));
  await add(page, 'drei');
  await account(page);
  await expect(status(page)).toHaveText(t.status.expired);
  await page.getByRole('button', { name: t.signInAgain }).click();
  await google(page).click();
  await expect(status(page)).toHaveText(t.status.done);
  await sync(page);
  expect(await terms(page)).toEqual(['drei', 'eins', 'zwei']);
  await expectSame(gate, ANNA, page);
});

test('two tabs renew one session together', async ({ gate, device }) => {
  const page = await device();
  await signIn(page, gate, ANNA);
  await sync(page);
  const other = await page.context().newPage();
  await other.goto('./#/settings/account');
  await expect(status(other)).toHaveText(t.status.done);
  await page.evaluate(() => localStorage.setItem('vosli.account', JSON.stringify({ ...JSON.parse(localStorage.getItem('vosli.account')!), expiresAt: 0 })));
  await Promise.all([page, other].map((tab) => tab.getByRole('button', { name: t.now }).click()));
  for (const tab of [page, other]) await expect(status(tab)).toHaveText(t.status.done);
  expect(gate.renewals).toBe(1);
  expect(await session(page)).toBe(await session(other));
});

test('an account is deleted only by its own person who signed in just now, and every device keeps its words', async ({ gate, device }) => {
  const [page, laptop, bens] = [await device(), await device(), await device()];
  await signIn(bens, gate, BEN);
  await add(bens, 'bens');
  await sync(bens);
  await signIn(page, gate, ANNA);
  await add(page, 'bleibt');
  await sync(page);
  await signIn(laptop, gate, ANNA);
  await sync(laptop);
  const anna = gate.idOf(ANNA);

  await page.getByRole('button', { name: t.remove }).click();
  const dialog = page.getByRole('dialog', { name: t.deleteTitle });
  const confirm = dialog.getByRole('button', { name: t.deleteConfirm });
  await expect(google(page)).toBeVisible();
  gate.person = BEN;
  await google(page).click();
  await expect(dialog.getByRole('alert')).toHaveText(t.problems.other);
  await expect(confirm).toHaveCount(0);
  expect(JSON.parse((await session(page))!).userId).toBe(anna);

  // Signed in again, but the page then stayed open too long. The renewed session is refused by the database itself.
  gate.person = ANNA;
  await google(page).click();
  await expect(confirm).toBeVisible();
  gate.age(ANNA, 601);
  await page.evaluate(() => localStorage.setItem('vosli.account', JSON.stringify({ ...JSON.parse(localStorage.getItem('vosli.account')!), expiresAt: 0 })));
  await confirm.click();
  await expect(dialog.getByRole('alert')).toHaveText(t.deleteAgain);
  expect(gate.calls.at(-1)).toEqual({ name: 'delete_account', status: 403 });
  expect([await gate.exists(ANNA), await gate.exists(BEN)]).toEqual([true, true]);

  await google(page).click();
  await confirm.click();
  await expect(page.getByText(t.goneTitle, { exact: true })).toBeVisible();
  expect(await admin(local, `select (select count(*) from auth.users where id = '${anna}') + (select count(*) from vosli.words where user_id = '${anna}') + (select count(*) from vosli.usage where user_id = '${anna}')`)).toBe('0');
  expect([await terms(page), await session(page), await readTable(page, 'sync')]).toEqual([['bleibt'], null, []]);

  await add(laptop, 'auch');
  await account(laptop);
  await expect(laptop.getByText(t.goneTitle, { exact: true }).or(status(laptop).filter({ hasText: t.status.expired }))).toBeVisible();
  expect(await terms(laptop)).toEqual(['auch', 'bleibt']);
  await sync(bens);
  await expectSame(gate, BEN, bens);
});

test('choosing the wrong person before deleting leaves no new account behind, and never takes an older one', async ({ gate, device }) => {
  const [page, elsewhere] = [await device(), await device()];
  // Ben has an account without a single word, from before.
  await signIn(elsewhere, gate, BEN);
  await sync(elsewhere);
  await signIn(page, gate, ANNA);
  await add(page, 'bleibt');
  await sync(page);
  await page.getByRole('button', { name: t.remove }).click();
  const dialog = page.getByRole('dialog', { name: t.deleteTitle });
  const deletions = () => gate.calls.filter(({ name }) => name === 'delete_account');

  gate.person = BEN;
  await google(page).click();
  await expect(dialog.getByRole('alert')).toHaveText(t.problems.other);
  expect([await gate.exists(BEN), deletions()]).toEqual([true, []]);

  const visits = gate.visits;
  gate.person = 'carla@example.test';
  await google(page).click();
  await expect.poll(() => gate.visits).toBe(visits + 1);
  await expect(dialog.getByRole('alert')).toHaveText(t.problems.other);
  expect([await gate.exists('carla@example.test'), deletions()]).toEqual([false, [{ name: 'delete_account', status: 200 }]]);
  expect([await gate.exists(ANNA), await gate.exists(BEN)]).toEqual([true, true]);
  await page.keyboard.press('Escape');
  await sync(page);
  await sync(elsewhere);
  await expectSame(gate, ANNA, page);
});

test('without an account words, study and an ended connection work, and nothing is asked of the project', async ({ gate, device }) => {
  // The published app as it is, with the files it keeps for offline use. Nothing here ever has a reason to pass the gate.
  const page = await device('allow');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const foreign: string[] = [];
  page.on('request', (request) => !request.url().startsWith('http://127.0.0.1:4175/') && !request.url().startsWith('blob:') && foreign.push(request.url()));
  await add(page, 'frei');
  await page.context().setOffline(true);
  await review(page);
  await add(page, 'offline');
  await page.context().setOffline(false);
  await page.reload();
  await account(page);
  await expect(page.getByRole('table', { name: t.compare.label })).toBeVisible();
  expect([await terms(page), await readTable(page, 'sync'), await session(page), gate.asked, foreign]).toEqual([['frei', 'offline'], [], null, 0, []]);
});
