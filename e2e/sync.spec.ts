import { expect, meetNewWords, test } from './fixtures';
import { readLibrary } from './library';
import { t } from '../src/i18n/strings';

const HARNESS = 'http://127.0.0.1:4174/e2e/harness.html';

test.describe('the engine on the database of the browser', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(HARNESS);
    await page.waitForFunction(() => 'runHarness' in window);
  });
  const run = (page: import('@playwright/test').Page, name: string) => page.evaluate((test) => (window as unknown as { runHarness: (t: string) => Promise<unknown> }).runHarness(test), name);

  test('three devices end with the same data', { tag: '@smoke' }, async ({ page }) => {
    expect(await run(page, 'devicesStayInStep')).toEqual({ problems: [], words: true });
  });

  test('a change and its note are written and undone together', async ({ page }) => {
    const { id, ...result } = (await run(page, 'changeAndNoteStandTogether')) as { id: string };
    expect(result).toEqual({ rejected: true, undone: [0, ['state']], noted: ['state', `words/${id}`] });
  });
});

test('without an account the app notes nothing and asks nobody', { tag: '@smoke' }, async ({ page, context, baseURL }) => {
  const asked: string[] = [];
  context.on('request', (request) => {
    const { origin } = new URL(request.url());
    if ((origin !== new URL(baseURL!).origin && origin !== 'null') || request.method() !== 'GET') asked.push(`${request.method()} ${request.url()}`);
  });
  await page.goto('./#/dictionary');
  await page.getByRole('link', { name: t.dictionary.addWord }).click();
  await page.getByRole('textbox', { name: t.lang.de.word, exact: true }).fill('danke');
  await page.getByRole('textbox', { name: t.lang.de.meaning, exact: true }).fill('teşekkürler');
  await page.getByRole('button', { name: t.common.save, exact: true }).click();
  await expect.poll(async () => (await readLibrary(page)).words!.length).toBe(1);

  await page.goto('./#/review');
  await meetNewWords(page);
  await page.getByLabel(t.practice.answerLabel).fill('teşekkürler');
  await page.getByTestId('practice-action').click();
  await expect.poll(async () => (await readLibrary(page)).reviewLogs!.length).toBe(1);

  const library = await readLibrary(page);
  expect([library.cards!.length, library.sync]).toEqual([1, []]);
  expect(asked).toEqual([]);
});
