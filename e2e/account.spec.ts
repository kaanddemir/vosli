import type { Page } from '@playwright/test';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { makeWord } from '../tests/support/fixtures';
import { uuid } from '../tests/support/ids';
import { Cloud } from './cloud';
import { expect, test } from './fixtures';
import { accessibilityProblems, overflowing, setTextSize, sidewaysScroll } from './layout';
import { readTable, writeTables } from './library';

/** Accounts in the published app, against a stand-in for the service (e2e/cloud.ts). Addresses and words are made up. */
const EMAIL = 'learner@example.com';
const t = en.account;

const words = (count: number, from = 'w') => Array.from({ length: count }, (_, at) => makeWord(uuid(`${from}${at}`), `${from}ort${at}`, null, 'anlam'));
const terms = async (page: Page) => (await readTable<{ term: string }>(page, 'words')).map(({ term }) => term).sort();
const status = (page: Page) => page.getByTestId('sync-status');
const session = (page: Page) => page.evaluate(() => localStorage.getItem('vosli.account'));

const google = (page: Page) => page.getByRole('button', { name: t.google });
/** From the account screen to Google and back. */
async function signIn(page: Page, cloud: Cloud, email = EMAIL) {
  cloud.person = email;
  await page.goto('./#/settings/account');
  await page.getByRole('button', { name: t.signIn }).click();
  await google(page).click();
}
const change = async (page: Page, term: string) => {
  await page.goto('./#/dictionary/new');
  await page.getByRole('textbox', { name: en.lang.de.word, exact: true }).fill(term);
  await page.getByRole('textbox', { name: en.lang.de.meaning, exact: true }).fill('anlam');
  await page.getByRole('button', { name: en.common.save, exact: true }).click();
  await expect.poll(async () => (await terms(page)).includes(term)).toBe(true);
};
/** Another device put these into the account. */
function fill(cloud: Cloud, rows: ReturnType<typeof words>, email = EMAIL) {
  const user = cloud.idOf(email);
  const rev = cloud.server.account(user).rev;
  cloud.server.now = Date.now();
  expect(cloud.server.push(user, { format: 1, seen: rev, changes: rows.map((record) => ({ table: 'words', record })) } as never)).toMatchObject({ status: 'ok' });
}

// In WebKit, requests of a page with a service worker pass the stand-in by and would reach the real project.
test.use({ serviceWorkers: async ({ browserName }, use) => use(browserName === 'chromium' ? 'allow' : 'block') });
let cloud: Cloud;
test.beforeEach(async ({ context }) => void (cloud = await new Cloud().open(context)));

test.describe('a new learner', () => {
  test.use({ existingLearner: false });

  test('goes on without an account and nobody is asked, now or later', { tag: '@smoke' }, async ({ page }) => {
    await page.goto('./');
    const welcome = page.locator('dialog.welcome-dialog');
    await expect(welcome.getByRole('button', { name: t.signIn })).toBeVisible();
    await welcome.getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name }).check();
    for (let step = 1; step < 4; step++) await page.getByTestId('welcome-continue').click();
    await welcome.getByRole('button', { name: new RegExp(`^${en.welcome.scratchTitle}`) }).click();
    await expect(welcome).toHaveCount(0);
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('.today-reminder[href="#/settings/account"]')).toHaveCount(0);
    await page.goto('./#/settings');
    await page.getByRole('link', { name: t.none }).click();
    await expect(page.getByRole('table', { name: t.compare.label })).toBeVisible();
    const { rows, yes, no } = t.compare;
    for (const name of [rows.features, rows.offline]) await expect(page.getByRole('row', { name: `${name} ${yes} ${yes}` })).toBeVisible();
    for (const name of [rows.devices, rows.progress, rows.newDevice]) await expect(page.getByRole('row', { name: `${name} ${no} ${yes}` })).toBeVisible();
    expect([cloud.asked, await session(page), await readTable(page, 'sync')]).toEqual([[], null, []]);
  });

  test('comes from the website’s link, signs in, and the words of the account end the welcome', { tag: '@smoke' }, async ({ page }) => {
    fill(cloud, words(3));
    const de = (await import('../src/i18n/de')).de.account;
    await page.goto('./?lang=de#/sign-in');
    await page.getByRole('button', { name: de.google }).click();
    await expect(async () => expect(await terms(page)).toEqual(['wort0', 'wort1', 'wort2'])).toPass({ timeout: 10_000 });
    await expect(page.locator('dialog.welcome-dialog')).toHaveCount(0);
    await expect(page.locator('h1.today-title')).toBeVisible();
  });

  test('comes back from Google in the language of the welcome', async ({ page }) => {
    const de = (await import('../src/i18n/de')).de.account;
    await page.goto('./?lang=de');
    await page.getByRole('button', { name: de.signIn }).click();
    await page.getByRole('button', { name: de.google }).click();
    await expect(page.getByRole('status').filter({ hasText: de.signedInAs })).toBeVisible();
    await expect(page.locator('dialog.welcome-dialog')).toHaveAttribute('data-step', '1');
  });

  test('creates an account during the welcome and still chooses how to begin', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: t.signIn }).click();
    await google(page).click();
    const signedIn = page.getByRole('status').filter({ hasText: t.signedInAs });
    await expect(signedIn).toContainText(EMAIL);
    // Who is signed in is read before Continue, not after it.
    const bottom = (box: { y: number; height: number } | null) => box!.y + box!.height;
    expect(bottom(await signedIn.boundingBox())).toBeLessThanOrEqual((await page.getByTestId('welcome-continue').boundingBox())!.y);
    await expect(page.locator('dialog.welcome-dialog')).toHaveAttribute('data-step', '1');
  });
});

test.describe('signing in', () => {
  test('opens from the website’s link once, also for someone who already learns here', async ({ page }) => {
    await page.goto('./#/sign-in');
    await expect(page.getByRole('dialog', { name: t.signIn })).toBeVisible();
    await page.getByRole('button', { name: t.without }).click();
    await page.reload();
    await expect(page.getByRole('table', { name: t.compare.label })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('the first synchronization', () => {
  test('uploads nothing before the learner agrees, then everything', { tag: '@smoke' }, async ({ page }) => {
    await page.goto('./');
    await writeTables(page, { words: words(5) });
    await signIn(page, cloud);
    const dialog = page.getByRole('dialog', { name: t.joinTitle });
    await expect(dialog).toContainText(t.joinBody(5));
    await dialog.getByRole('button', { name: t.notNow }).click();
    await expect(status(page)).toHaveText(t.status.choice);
    expect(cloud.asked.filter((path) => /pull|push/u.test(path))).toEqual([]);
    await page.getByRole('button', { name: t.setUp }).click();
    await dialog.getByRole('button', { name: t.joinConfirm }).click();
    await expect(status(page)).toHaveText(t.status.done);
    expect(cloud.server.dump(cloud.idOf(EMAIL)).size).toBe(5);
    await expect(page.getByTestId('last-sync')).not.toHaveText(t.never);
    await expect(page.getByRole('switch', { name: t.syncSwitch, exact: true })).toHaveAccessibleDescription(t.noBackup);
  });

  for (const how of ['join', 'replace'] as const) {
    test(`with words on both sides: ${how}`, async ({ page }) => {
      await page.goto('./');
      await writeTables(page, { words: words(2, 'h') });
      fill(cloud, words(3));
      await signIn(page, cloud);
      const dialog = page.getByRole('dialog', { name: t.bothTitle });
      await expect(dialog.getByRole('definition')).toHaveText([en.common.words(2), en.common.words(3)]);
      await expect(dialog.getByRole('radio', { name: t.together })).toBeChecked();
      if (how === 'replace') await dialog.getByRole('radio', { name: t.replace }).check();
      const download = how === 'replace' ? page.waitForEvent('download') : null;
      await dialog.getByRole('button', { name: en.welcome.continue }).click();
      await download;
      await expect(status(page)).toHaveText(t.status.done);
      expect(await terms(page)).toEqual(how === 'join' ? ['hort0', 'hort1', 'wort0', 'wort1', 'wort2'] : ['wort0', 'wort1', 'wort2']);
    });
  }

  test('shows how a large library comes along, survives a reload in between, and blocks nothing', async ({ page }) => {
    test.slow();
    fill(cloud, words(6000));
    cloud.server.pageRecords = 1000;
    cloud.slow = 700;
    await signIn(page, cloud);
    const bar = page.getByRole('progressbar', { name: t.down });
    await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow'))).toBeGreaterThan(20);
    await expect(page.getByText(t.progressNote)).toBeVisible();
    await page.reload();
    await expect(bar).toBeVisible();
    await page.goto('./#/dictionary');
    await expect(page.getByRole('link', { name: en.dictionary.addWord })).toBeEnabled();
    await expect.poll(async () => (await readTable(page, 'words')).length, { timeout: 30_000 }).toBe(6000);
    await page.goto('./#/settings/account');
    await expect(status(page)).toHaveText(t.status.done);
    await expect(bar).toHaveCount(0);
  });
});

test.describe('signed in', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, cloud);
    await expect(status(page)).toHaveText(t.status.done);
  });
  test('a change goes by itself, waits while offline, and goes when the connection returns', async ({ page, context, browserName }) => {
    cloud.offline = true;
    await change(page, 'danke');
    await page.goto('./#/settings/account');
    await expect(page.getByTestId('unsent')).toHaveText('1');
    await page.getByRole('button', { name: t.now }).click();
    await expect(status(page)).toHaveText(t.status.offline);
    // A start without any connection keeps the session and the words. Without the service worker, only the service is away.
    if (browserName === 'chromium') {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await context.setOffline(true);
    }
    await page.reload();
    await expect(page.getByText(EMAIL)).toBeVisible();
    cloud.offline = false;
    await context.setOffline(false);
    await expect(status(page)).toHaveText(t.status.done);
    await expect(page.getByTestId('unsent')).toHaveCount(0);
    expect(cloud.server.dump(cloud.idOf(EMAIL)).size).toBe(1);
  });

  test('an ended session asks to sign in again, on Home too, and loses nothing', async ({ page }) => {
    cloud.offline = true;
    await change(page, 'bitte');
    cloud.offline = false;
    cloud.ended = true;
    await page.goto('./');
    await page.reload();
    await page.getByRole('link', { name: t.status.expired }).click();
    await page.getByRole('button', { name: t.signInAgain }).click();
    await google(page).click();
    await expect(status(page)).toHaveText(t.status.done);
    expect(cloud.visits.at(-1)!.get('login_hint')).toBe(EMAIL);
    expect(cloud.server.dump(cloud.idOf(EMAIL)).size).toBe(1);
  });

  test('a usage limit is said calmly and learning goes on', async ({ page }) => {
    cloud.server.limits.requests = 0;
    await page.getByRole('button', { name: t.now }).click();
    await expect(status(page)).toContainText(t.usageUntil('').slice(0, -2));
    await change(page, 'weiter');
    await page.goto('./#/');
    await expect(page.locator('.today-reminder[href="#/settings/account"]')).toHaveCount(0);
  });

  test('a wait the service asked for stays said, however often the learner tries', async ({ page }) => {
    cloud.server.limits.requests = 0;
    const [now, limit] = [page.getByRole('button', { name: t.now }), t.usageUntil('').slice(0, -2)];
    await now.click();
    await expect(status(page)).toContainText(limit);
    const asked = cloud.asked.length;
    await now.click();
    await page.waitForTimeout(600);
    await expect(status(page)).toContainText(limit);
    await expect(now).toBeEnabled();
    expect(cloud.asked.length).toBe(asked);
  });

  test('a busy service is not called a lost connection, and what waits goes later', async ({ page }) => {
    cloud.busy = 'gateway';
    await change(page, 'eins');
    await page.goto('./#/settings/account');
    await expect(status(page)).toHaveText(t.status.busy, { timeout: 10_000 });
    await expect(page.getByTestId('unsent')).toHaveText('1');
    cloud.busy = null;
    await expect(status(page)).toHaveText(t.status.done, { timeout: 15_000 });
    expect(cloud.server.dump(cloud.idOf(EMAIL)).size).toBe(1);
  });

  test('a full service still gives, and keeps nothing from learning, backups or leaving', async ({ page }) => {
    const [word] = words(1, 'fern');
    cloud.server.push(cloud.idOf(EMAIL), { format: 1, seen: 0, changes: [{ table: 'words', record: word! }] });
    cloud.busy = 'full';
    await change(page, 'bleibt');
    await page.goto('./#/settings/account');
    await expect(status(page)).toHaveText(t.status.busy, { timeout: 10_000 });
    await expect.poll(async () => (await terms(page)).sort()).toEqual(['bleibt', word!.term].sort());
    await expect(page.getByTestId('unsent')).toHaveText('1');
    await page.reload();
    await expect(page.getByTestId('unsent')).toHaveText('1');
    await page.goto('./#/settings');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: en.settings.download }).click();
    await download;
  });

  test('a full account says what helps, keeps what waits, and goes on once a word is deleted', async ({ page }) => {
    const [word] = words(1, 'fern');
    cloud.server.push(cloud.idOf(EMAIL), { format: 1, seen: 0, changes: [{ table: 'words', record: word! }] });
    cloud.busy = 'storage';
    await change(page, 'bleibt');
    await page.goto('./#/settings/account');
    await expect(status(page)).toHaveText(t.status.storage, { timeout: 10_000 });
    await expect(page.getByTestId('unsent')).toHaveText('1');
    await expect.poll(async () => (await terms(page)).sort()).toEqual(['bleibt', word!.term].sort());
    await page.reload();
    await expect(status(page)).toHaveText(t.status.storage, { timeout: 10_000 });
    await expect(page.getByTestId('unsent')).toHaveText('1');
    await page.goto('./#/settings');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: en.settings.download }).click();
    await download;
    cloud.server.storage = Infinity;
    cloud.busy = null;
    await page.goto('./#/settings/account');
    await page.getByRole('button', { name: t.now }).click();
    await expect(status(page)).toHaveText(t.status.done, { timeout: 15_000 });
    expect(cloud.server.dump(cloud.idOf(EMAIL)).size).toBe(2);
  });

  test('signing out keeps the words, or removes them after naming what never left', async ({ page }) => {
    cloud.offline = true;
    await change(page, 'nurhier');
    await page.goto('./#/settings/account');
    await page.getByRole('button', { name: t.signOut }).click();
    const dialog = page.getByRole('dialog', { name: t.signOutTitle });
    await expect(dialog.getByRole('radio', { name: t.keep })).toBeChecked();
    await dialog.getByRole('radio', { name: t.removeWords }).check();
    await expect(dialog.getByText(t.unsentWarning(1))).toBeVisible();
    await dialog.getByRole('radio', { name: t.keep }).check();
    await dialog.getByRole('button', { name: t.signOut }).click();
    await expect(page.getByRole('table', { name: t.compare.label })).toBeVisible();
    expect([await terms(page), await session(page), await readTable(page, 'sync')]).toEqual([['nurhier'], null, []]);
    const before = cloud.asked.length;
    await page.reload();
    await expect(page.getByRole('table', { name: t.compare.label })).toBeVisible();
    expect(cloud.asked.length).toBe(before);
  });

  test('removing the words on signing out empties this device alone', async ({ page }) => {
    await change(page, 'danke');
    await page.goto('./#/settings/account');
    await page.getByRole('button', { name: t.now }).click();
    await expect(page.getByTestId('unsent')).toHaveCount(0);
    await page.getByRole('button', { name: t.signOut }).click();
    const dialog = page.getByRole('dialog', { name: t.signOutTitle });
    await dialog.getByRole('radio', { name: t.removeWords }).check();
    await dialog.getByRole('button', { name: t.signOut }).click();
    // The app starts over once the words are gone.
    await expect(async () => expect([await session(page), await terms(page)]).toEqual([null, []])).toPass({ timeout: 5000 });
    expect(cloud.server.dump(cloud.idOf(EMAIL)).size).toBe(1);
  });

  test('another account never sees these words without a choice', async ({ page }) => {
    await change(page, 'meins');
    await page.goto('./#/settings/account');
    await page.getByRole('button', { name: t.now }).click();
    await expect(page.getByTestId('unsent')).toHaveCount(0);
    await page.getByRole('button', { name: t.switch }).click();
    await page.getByRole('dialog', { name: t.switchTitle }).getByRole('button', { name: t.switchConfirm }).click();
    cloud.person = 'other@example.com';
    await google(page).click();
    await expect(page.getByRole('dialog', { name: t.joinTitle })).toBeVisible();
    expect(cloud.server.dump(cloud.idOf('other@example.com')).size).toBe(0);
  });

  test('an account deleted elsewhere is said, and this device goes on alone', async ({ page }) => {
    await change(page, 'bleibt');
    cloud.remove(EMAIL);
    await page.goto('./#/settings/account');
    await expect(page.getByText(t.gone)).toBeVisible({ timeout: 10_000 });
    // Once the learner has seen it and left, it is over. Reloading before the app has left the screen would be staying.
    await page.goto('./#/');
    await expect(page.getByRole('heading', { name: en.home.title })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: en.home.title })).toBeVisible();
    await expect(page.locator('.today-reminder[href="#/settings/account"]')).toHaveCount(0);
    expect(await terms(page)).toEqual(['bleibt']);
  });

  test('what two devices disagree about waits for the learner, by name, and is settled in one place', async ({ page }) => {
    const [word, other] = words(2, 'q');
    await writeTables(page, { sync: [word, other].map((held) => ({ key: `held/words/${held!.id}`, why: 'deleted', word: held, cards: [], reviewLogs: [], members: [], importRows: [] })) });
    await page.goto('./#/');
    await page.reload();
    await page.getByRole('link', { name: t.reminders.held }).click();
    await page.getByRole('button', { name: t.heldRow }).click();
    const dialog = page.getByRole('dialog', { name: t.heldTitle });
    expect(await accessibilityProblems(page, { within: 'dialog', everyRule: false })).toEqual([]);
    // Coming back is the choice that loses nothing, and nothing happens before Save.
    await expect(dialog.getByRole('group', { name: word!.term }).getByRole('radio', { name: t.bringBack })).toBeChecked();
    await dialog.getByRole('group', { name: other!.term }).getByRole('radio', { name: t.letGo }).check();
    expect([await terms(page), (await readTable<{ key: string }>(page, 'sync')).filter(({ key }) => key.startsWith('held/')).length]).toEqual([[], 2]);
    await dialog.getByRole('button', { name: en.common.save }).click();
    await expect(dialog).toHaveCount(0);
    expect(await terms(page)).toEqual([word!.term]);
    await expect(page.getByText(t.heldRow)).toHaveCount(0);
  });

  test('what the account refuses is named with the reason and leads to the word', async ({ page }) => {
    await writeTables(page, { words: [{ ...makeWord(uuid('ahead'), 'morgen', null, 'yarın'), updatedAt: Date.now() + 40 * 86_400_000 }] });
    // Written past the app, so the change has to be noted by hand.
    await writeTables(page, { sync: [...(await readTable(page, 'sync')), { key: `words/${uuid('ahead')}`, base: null }] });
    await page.reload();
    await page.getByRole('button', { name: t.waitingRow }).click();
    const row = page.getByRole('dialog', { name: t.waitingTitle }).getByRole('link', { name: 'morgen' });
    await expect(row).toContainText(t.waitingReasons.future);
    await row.click();
    await expect(page.getByRole('heading', { name: 'morgen' })).toBeVisible();
  });

  test('an outdated app offers the update instead of trying again', async ({ page, context }) => {
    await context.route('**/rpc/pull', (route) => (route.request().method() === 'OPTIONS' ? route.fallback() : route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, json: { status: 'format' } })));
    await page.reload();
    await expect(status(page)).toHaveText(t.status.update);
    await expect(page.getByRole('button', { name: t.now })).toHaveCount(0);
    await context.unroute('**/rpc/pull');
    await page.getByRole('button', { name: en.update.apply }).click();
    await expect(status(page)).toHaveText(t.status.done);
  });

  test('two tabs know the same account, and signing out in one reaches the other', async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto('./#/settings/account');
    await expect(other.getByText(EMAIL)).toBeVisible();
    await page.getByRole('button', { name: t.signOut }).click();
    await page.getByRole('dialog').getByRole('button', { name: t.signOut }).click();
    await expect(other.getByRole('table', { name: t.compare.label })).toBeVisible();
  });

  test('a reset asks where, and on this device alone leaves the account whole', async ({ page }) => {
    await change(page, 'danke');
    await page.goto('./#/settings/account');
    await page.getByRole('button', { name: t.now }).click();
    await expect(page.getByTestId('unsent')).toHaveCount(0);
    await page.goto('./#/settings');
    await page.getByRole('button', { name: en.settings.reset }).click();
    const dialog = page.getByRole('dialog', { name: en.settings.resetTitle });
    await dialog.getByRole('radio', { name: t.scopeDevice }).check();
    await dialog.getByRole('button', { name: en.settings.resetConfirm }).click();
    await expect(page.locator('dialog.welcome-dialog')).toBeVisible();
    expect([await terms(page), await session(page), cloud.server.dump(cloud.idOf(EMAIL)).size]).toEqual([[], null, 1]);
  });

  test('a reset of all devices reaches the account and stays signed in', async ({ page }) => {
    await change(page, 'danke');
    await page.goto('./#/settings');
    await page.getByRole('button', { name: en.settings.reset }).click();
    const dialog = page.getByRole('dialog', { name: en.settings.resetTitle });
    await dialog.getByRole('radio', { name: t.scopeAll }).check();
    await dialog.getByRole('button', { name: en.settings.resetConfirm }).click();
    // The app starts over once the words are gone.
    await expect(async () => expect(await terms(page)).toEqual([])).toPass({ timeout: 5000 });
    await expect.poll(() => [...cloud.server.dump(cloud.idOf(EMAIL)).keys()].filter((key) => key.startsWith('words/')), { timeout: 15_000 }).toEqual([]);
    expect(await session(page)).not.toBeNull();
  });
});

test.describe('Google', () => {
  /** The address holds nothing of the way back, and nothing of it waits on the device. */
  const clean = async (page: Page) => {
    expect(page.url()).not.toMatch(/code|error|sb=/u);
    expect(await page.evaluate(() => localStorage.getItem('vosli.sign-in-google'))).toBeNull();
  };
  const enter = async (page: Page) => {
    await page.goto('./#/sign-in');
    await google(page).click();
    await expect(page.getByText(cloud.person)).toBeVisible();
  };

  test('signs in, asks for the address alone, and synchronizes only after a yes', { tag: '@smoke' }, async ({ page }) => {
    await page.goto('./');
    await writeTables(page, { words: words(2) });
    await page.goto('./#/sign-in');
    await expect(page.getByRole('button', { name: t.without })).toBeVisible();
    expect(cloud.asked).toEqual([]);
    await google(page).click();
    await expect(page.getByRole('dialog', { name: t.joinTitle })).toBeVisible();
    await clean(page);
    expect(cloud.asked.filter((path) => /pull|push/u.test(path))).toEqual([]);
    expect([cloud.visits[0]!.get('scope'), cloud.visits[0]!.get('prompt'), cloud.visits[0]!.get('login_hint')]).toEqual(['openid email', 'select_account', null]);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('google-token');
    await page.getByRole('button', { name: t.joinConfirm }).click();
    await expect(status(page)).toHaveText(t.status.done);
    await page.reload();
    await expect(status(page)).toHaveText(t.status.done);
    expect(cloud.visits).toHaveLength(1);
  });

  test('turning back is no error, and every other end is said with a way on', async ({ page }) => {
    await page.goto('./#/sign-in');
    cloud.refusal = { error: 'access_denied', error_description: 'The user denied the request' };
    await google(page).click();
    await expect.poll(() => cloud.visits.length).toBe(1);
    await expect(google(page)).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await clean(page);
    for (const [error_code, text] of [['signup_disabled', t.problems.closed], ['provider_email_needs_verification', t.problems.unverified], ['bad_oauth_state', t.problems.stale], ['unexpected_failure', t.problems.failed]] as const) {
      cloud.refusal = { error: 'access_denied', error_code, error_description: 'x' };
      await google(page).click();
      await expect(page.getByRole('alert')).toHaveText(text);
      await clean(page);
    }
    cloud.refusal = null;
    cloud.late = true;
    await google(page).click();
    await expect(page.getByRole('alert')).toHaveText(t.problems.stale);
    cloud.late = false;
    const visits = cloud.visits.length;
    cloud.google = false;
    await google(page).click();
    await expect(page.getByRole('alert')).toHaveText(t.problems.closed);
    cloud.offline = true;
    await google(page).click();
    await expect(page.getByRole('alert')).toHaveText(t.problems.offline);
    expect([cloud.visits.length, await session(page)]).toEqual([visits, null]);
    [cloud.offline, cloud.google] = [false, true];
    await google(page).click();
    await expect(status(page)).toHaveText(t.status.done);
  });

  test('a code this browser did not ask for signs nobody in', async ({ page }) => {
    await page.goto(`./?code=${uuid('foreign')}`);
    await expect(page.getByRole('alert')).toHaveText(t.problems.stale);
    await clean(page);
    expect([cloud.asked, await session(page)]).toEqual([[], null]);
  });

  test('another account is asked about before any word of this device reaches it', async ({ page }) => {
    await enter(page);
    await change(page, 'meins');
    await page.goto('./#/settings/account');
    await page.getByRole('button', { name: t.now }).click();
    await expect(page.getByTestId('unsent')).toHaveCount(0);
    cloud.person = 'other@example.com';
    await page.getByRole('button', { name: t.switch }).click();
    await page.getByRole('dialog', { name: t.switchTitle }).getByRole('button', { name: t.switchConfirm }).click();
    await google(page).click();
    await expect(page.getByRole('dialog', { name: t.joinTitle })).toBeVisible();
    expect(cloud.server.dump(cloud.idOf('other@example.com')).size).toBe(0);
  });

  test('deletes only after the same person signed in again, and says it before', async ({ page }) => {
    await enter(page);
    await change(page, 'bleibt');
    await page.goto('./#/settings/account');
    const mine = JSON.parse((await session(page))!).userId;
    const dialog = page.getByRole('dialog', { name: t.deleteTitle });
    const confirm = dialog.getByRole('button', { name: t.deleteConfirm });
    await page.getByRole('button', { name: t.remove }).click();
    await expect(google(page)).toBeVisible();
    await expect(confirm).toHaveCount(0);

    cloud.person = 'other@example.com';
    await google(page).click();
    await expect(dialog.getByRole('alert')).toHaveText(t.problems.other);
    await expect(confirm).toHaveCount(0);
    expect(cloud.visits.at(-1)!.get('login_hint')).toBe(EMAIL);
    expect(JSON.parse((await session(page))!).userId).toBe(mine);

    cloud.refusal = { error: 'access_denied' };
    await google(page).click();
    await expect.poll(() => cloud.visits.length).toBe(3);
    await expect(google(page)).toBeEnabled();
    await expect(confirm).toHaveCount(0);

    cloud.refusal = null;
    cloud.person = EMAIL;
    await google(page).click();
    await expect(confirm).toBeVisible();
    expect(cloud.asked.filter((path) => path.endsWith('delete_account'))).toEqual([]);
    cloud.ago = 700_000;
    await confirm.click();
    await expect(dialog.getByRole('alert')).toHaveText(t.deleteAgain);
    await expect(confirm).toHaveCount(0);

    cloud.ago = 0;
    await google(page).click();
    cloud.failDeletion = true;
    await confirm.click();
    await expect(dialog.getByRole('alert')).toHaveText(t.deleteFailed);
    cloud.failDeletion = false;
    await confirm.click();
    await expect(page.getByText(t.goneTitle, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(t.goneTitle, { exact: true })).toBeVisible();
    expect([cloud.server.accounts.has(mine), await terms(page), await session(page), await readTable(page, 'sync')]).toEqual([false, ['bleibt'], null, []]);
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`every account screen fits at 320 px with 200% text and is accessible, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ colorScheme: theme });
    const fits = async () => expect([await sidewaysScroll(page), await overflowing(page), await accessibilityProblems(page)]).toEqual([0, [], []]);
    const email = 'bartholomew.fitzgerald@northwind-industries-holdings.example.com';
    await page.goto('./');
    await writeTables(page, { words: words(2, 'h') });
    fill(cloud, words(3), email);
    await page.goto('./#/settings/account');
    await setTextSize(page, 32);
    await fits();
    await page.getByRole('button', { name: t.signIn }).click();
    await fits();
    cloud.person = email;
    await google(page).click();
    await expect(page.getByRole('dialog', { name: t.bothTitle })).toBeVisible();
    await setTextSize(page, 32);
    await fits();
    await page.getByRole('button', { name: en.welcome.continue }).click();
    await expect(status(page)).toHaveText(t.status.done);
    await fits();
    for (const name of [t.signOut, t.remove]) {
      await page.getByRole('button', { name }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await fits();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });
}

for (const [locale, texts] of [['tr', tr], ['de', de], ['en', en]] as const) {
  test(`what the learner has to look at fits at 320 px with 200% text and is accessible, ${locale}`, async ({ page }) => {
    await signIn(page, cloud);
    await expect(status(page)).toHaveText(t.status.done);
    const long = makeWord(uuid('long'), 'Donaudampfschifffahrtsgesellschaftskapitän', 'der', 'anlam');
    const known = makeWord(uuid('known'), 'Apfel', 'der', 'elma');
    const ahead = { ...makeWord(uuid('ahead'), 'Rindfleischetikettierungsüberwachung', 'die', 'anlam'), updatedAt: Date.now() + 40 * 86_400_000 };
    await writeTables(page, {
      words: [known, ahead],
      sync: [
        ...(await readTable(page, 'sync')),
        { key: `words/${ahead.id}`, base: null },
        { key: `held/words/${long.id}`, why: 'deleted', word: long, cards: [], reviewLogs: [], members: [], importRows: [] },
        { key: `held/cards/${known.id}/to_meaning`, why: 'card', card: null },
      ],
    });
    await page.evaluate(([value, notices]) => {
      localStorage.setItem('vosli.locale', value!);
      localStorage.setItem('vosli.sync-notices', notices!);
    }, [locale, JSON.stringify(['text', 'told_apart', 'restarted', 'collection_deleted'].map((kind, at) => ({ kind, id: String(at), name: long.term })))]);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('./#/settings/account');
    await page.reload();
    for (const [row, title] of [[texts.account.heldRow, texts.account.heldTitle], [texts.account.waitingRow, texts.account.waitingTitle], [texts.account.noticesRow, texts.account.noticesTitle]] as const) {
      await page.getByRole('button', { name: row }).click();
      await expect(page.getByRole('dialog', { name: title })).toBeVisible();
      await setTextSize(page, 32);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        expect([await sidewaysScroll(page), await overflowing(page), await accessibilityProblems(page)]).toEqual([0, [], []]);
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });

  test(`what makes synchronization wait is said in full at 320 px with 200% text, ${locale}`, async ({ page }) => {
    await signIn(page, cloud);
    await expect(status(page)).toHaveText(t.status.done);
    // Something has to wait, or a full account has nothing to say.
    cloud.offline = true;
    await change(page, 'wartet');
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate((value) => localStorage.setItem('vosli.locale', value), locale);
    const now = page.getByRole('button', { name: texts.account.now });
    for (const [kind, text] of [['offline', texts.account.status.offline], ['gateway', texts.account.status.busy], ['storage', texts.account.status.storage], ['usage', texts.account.usageUntil('|').split('|')[0]!.trim()]] as const) {
      [cloud.offline, cloud.busy, cloud.server.limits.requests] = [kind === 'offline', kind === 'gateway' || kind === 'storage' ? kind : null, kind === 'usage' ? 0 : 300];
      await page.goto('./#/settings/account');
      await page.reload();
      await setTextSize(page, 32);
      await expect(status(page)).toContainText(text, { timeout: 10_000 });
      await expect(now).toBeEnabled();
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        expect([await sidewaysScroll(page), await overflowing(page), await accessibilityProblems(page)]).toEqual([0, [], []]);
      }
    }
  });
}
