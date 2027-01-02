import type { Page } from '@playwright/test';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { expect, SET_ADDED, showAll, test } from './fixtures';
import { readTable } from './library';
import { accessibilityProblems, setTextSize, tabKey } from './layout';

/** The first start: a new learner meets the welcome; anyone who used Vosli before never does. */

async function meta(page: Page): Promise<Record<string, unknown>> {
  return readTable<{ key: string; value: unknown }>(page, 'meta').then((rows) => Object.fromEntries(rows.map((row) => [row.key, row.value])));
}

const welcome = (page: Page) => page.locator('dialog.welcome-dialog');
const savedLocale = (page: Page) => page.evaluate(() => localStorage.getItem('vosli.locale'));

/** Steps 1 to 3: the choices already made on step 1, the goal as it stands, then on to "how to start". */
async function toStart(page: Page) {
  await page.getByTestId('welcome-continue').click();
  await expect(welcome(page)).toHaveAttribute('data-step', '2');
  await page.getByTestId('welcome-continue').click();
  await expect(welcome(page)).toHaveAttribute('data-step', '3');
  await page.getByTestId('welcome-continue').click();
}

/** One of the ways to begin on the last step, by its title. */
const option = (page: Page, title: string) => welcome(page).getByRole('button', { name: new RegExp(`^${title}`) });

async function chooseGerman(page: Page) {
  await page.goto('./');
  await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name }).check();
  await toStart(page);
}

test.describe('a new learner', () => {
  test.use({ existingLearner: false });

  test('is welcomed over Home, with English chosen, no learning language yet and Continue waiting', async ({ page }) => {
    await page.goto('./#/dictionary');
    await expect(welcome(page)).toBeVisible();
    await expect(welcome(page).getByRole('heading', { level: 2 })).toHaveText(en.welcome.title);
    // The real Home is behind it, whatever address the page opened at.
    await expect(page.locator('h1.today-title')).toHaveText(en.home.title);
    const interfaceGroup = welcome(page).getByRole('group', { name: en.welcome.interface });
    await expect(interfaceGroup.getByRole('radio')).toHaveCount(3);
    await expect(interfaceGroup.getByRole('radio', { name: 'English' })).toBeChecked();
    await expect(interfaceGroup.getByRole('radio', { name: 'English' })).toBeFocused();
    const learningGroup = welcome(page).getByRole('group', { name: en.welcome.learning });
    await expect(learningGroup.getByRole('radio', { name: en.lang.de.name })).not.toBeChecked();
    await expect(learningGroup.getByRole('radio', { name: en.lang.en.name })).not.toBeChecked();
    await expect(page.getByTestId('welcome-continue')).toBeDisabled();
  });

  test('cannot be dismissed: not by Escape, twice, nor the backdrop, and Tab stays inside', async ({ page }) => {
    await page.goto('./');
    await expect(welcome(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(welcome(page)).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(welcome(page)).toBeVisible();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.closest('dialog.welcome-dialog') !== null || document.activeElement === document.body)).toBe(true);
    }
    expect(await meta(page)).not.toHaveProperty('onboarding');
  });

  test('translates at once when another interface language is tried, but saves nothing until Continue', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('radio', { name: 'Türkçe' }).check();
    await expect(welcome(page).getByRole('heading', { level: 2 })).toHaveText(tr.welcome.title);
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page.locator('h1.today-title')).toHaveText(tr.home.title);
    expect(await savedLocale(page)).toBeNull();
    // Nothing was chosen yet, so a reload starts the welcome over, in English.
    await page.reload();
    await expect(welcome(page).getByRole('heading', { level: 2 })).toHaveText(en.welcome.title);
    expect(await savedLocale(page)).toBeNull();
  });

  test('saves both choices on Continue: English to learn, in a Turkish interface, kept after a reload', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('radio', { name: 'Türkçe' }).check();
    await welcome(page).getByRole('group', { name: tr.welcome.learning }).getByRole('radio', { name: tr.lang.en.name }).check();
    await expect(page.getByTestId('welcome-continue')).toBeEnabled();
    await toStart(page);
    // Nothing is saved before the last step is answered.
    expect(await savedLocale(page)).toBeNull();
    expect(await meta(page)).not.toHaveProperty('onboarding');
    await option(page, tr.welcome.scratchTitle).click();
    await expect(welcome(page)).toHaveCount(0);
    // The welcome is the choice itself: Settings' question before a switch never follows it.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: tr.lang.en.switchTitle })).toHaveCount(0);
    expect(await savedLocale(page)).toBe('tr');
    expect(await meta(page)).toMatchObject({ learningLanguage: 'en', dailyGoal: 'light', onboarding: { via: 'welcome' } });
    // Starting from scratch opens Home; opened again, it stays without the welcome.
    await expect(page).toHaveURL(/#\/$/);
    await page.goto('./#/');
    await page.reload();
    await expect(page.locator('h1.today-title')).toHaveText(tr.home.title);
    await expect(welcome(page)).toHaveCount(0);
    await expect(page.getByTestId('home-workspace')).toHaveText(tr.home.workspace(0));
  });

  test('comes back after Reset all data, in the interface language kept, with no learning language chosen', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('radio', { name: 'Deutsch' }).check();
    await welcome(page).getByRole('group', { name: de.welcome.learning }).getByRole('radio', { name: de.lang.de.name }).check();
    await toStart(page);
    await option(page, de.welcome.scratchTitle).click();
    await expect(welcome(page)).toHaveCount(0);
    await page.goto('./#/settings');
    await page.getByRole('button', { name: de.settings.reset }).click();
    await page.getByRole('dialog', { name: de.settings.resetTitle }).getByRole('button', { name: de.settings.resetConfirm }).click();
    await expect(welcome(page)).toBeVisible();
    await expect(welcome(page).getByRole('heading', { level: 2 })).toHaveText(de.welcome.title);
    await expect(welcome(page).getByRole('group', { name: de.welcome.interface }).getByRole('radio', { name: 'Deutsch' })).toBeChecked();
    await expect(page.getByTestId('welcome-continue')).toBeDisabled();
    expect(await savedLocale(page)).toBe('de');
    expect(await meta(page)).not.toHaveProperty('onboarding');
  });

  test('finishing in one tab closes the welcome in another', async ({ page, context }) => {
    await page.goto('./');
    const other = await context.newPage();
    await other.goto('./');
    await expect(welcome(other)).toBeVisible();
    await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name }).check();
    await toStart(page);
    await option(page, en.welcome.scratchTitle).click();
    await expect(welcome(other)).toHaveCount(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`fits at 320px with 200% text, keyboard-ready and accessible, ${theme}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto('./');
      await setTextSize(page, 32);
      await expect(welcome(page)).toBeVisible();
      const box = (await welcome(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(await welcome(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      // Text this large leaves no room for the fox, so it steps aside.
      await expect(page.locator('.welcome-step-active .welcome-fox')).toBeHidden();
      // Chosen from the keyboard alone: arrows move within a group, Tab moves on.
      await page.keyboard.press(tabKey(browserName));
      await expect(welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name })).toBeFocused();
      await page.keyboard.press('Space');
      const continueButton = page.getByTestId('welcome-continue');
      await expect(continueButton).toBeEnabled();
      await continueButton.scrollIntoViewIfNeeded();
      await expect(continueButton).toBeInViewport();
      expect((await continueButton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const axe = () => accessibilityProblems(page, { within: 'dialog', everyRule: false });
      expect(await axe()).toEqual([]);
      // Every step fits and passes, the longest one too.
      for (const step of [2, 3, 4]) {
        await page.getByTestId('welcome-continue').click();
        await expect(welcome(page)).toHaveAttribute('data-step', String(step));
        expect(await welcome(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        expect(await axe()).toEqual([]);
      }
      await expect(option(page, en.welcome.scratchTitle)).toBeVisible();
    });
  }

  test('shows the fox where there is room, blurs Home behind it, and does not move when motion is reduced', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('./');
    await expect(page.locator('.welcome-step-active .welcome-fox')).toBeVisible();
    expect(await welcome(page).evaluate((element) => getComputedStyle(element, '::backdrop').backdropFilter)).toContain('blur');
    expect(await welcome(page).evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  });
});

test.describe('the four steps', () => {
  test.use({ existingLearner: false });

  test('show where the learner is, and going back keeps what was chosen', async ({ page }) => {
    await page.goto('./');
    await expect(welcome(page).locator('.welcome-progress')).toContainText('1/4');
    await expect(welcome(page).getByRole('button', { name: en.welcome.back })).toHaveCount(0);
    await welcome(page).getByRole('radio', { name: 'Türkçe' }).check();
    await welcome(page).getByRole('group', { name: tr.welcome.learning }).getByRole('radio', { name: tr.lang.de.name }).check();
    await page.getByTestId('welcome-continue').click();
    await expect(welcome(page).locator('.welcome-progress')).toContainText('2/4');
    await expect(welcome(page).getByRole('heading', { level: 2 })).toHaveText(tr.welcome.introTitle);
    await expect(welcome(page).getByRole('heading', { level: 2 })).toBeFocused();
    await welcome(page).getByRole('button', { name: tr.welcome.back }).click();
    await expect(welcome(page).getByRole('radio', { name: 'Türkçe' })).toBeChecked();
    await expect(welcome(page).getByRole('group', { name: tr.welcome.learning }).getByRole('radio', { name: tr.lang.de.name })).toBeChecked();
    await toStart(page);
    await expect(welcome(page).locator('.welcome-progress')).toContainText('4/4');
    await expect(welcome(page).getByRole('heading', { level: 2 })).toHaveText(tr.welcome.startTitle);
    // Three ways to begin and nothing else to decide: no language is asked again. A1 Essentials leads, Import follows,
    // and scratch is a quiet link.
    await expect(welcome(page).getByRole('radio')).toHaveCount(0);
    await expect(option(page, tr.welcome.starterTitle)).toHaveClass(/btn-primary/);
    await expect(option(page, tr.welcome.importTitle)).not.toHaveClass(/btn-primary/);
    await expect(option(page, tr.welcome.scratchTitle)).toHaveClass(/link-btn/);
  });

  test('keep the dialog the same size from step to step', async ({ page }) => {
    await chooseGerman(page);
    const fourth = (await welcome(page).boundingBox())!;
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    const third = (await welcome(page).boundingBox())!;
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    const second = (await welcome(page).boundingBox())!;
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    const first = (await welcome(page).boundingBox())!;
    expect(second.width).toBe(first.width);
    expect(third.width).toBe(first.width);
    expect(fourth.width).toBe(first.width);
    expect(Math.abs(fourth.height - first.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(second.height - first.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(third.height - first.height)).toBeLessThanOrEqual(1);
  });

  test('focus follows the steps, forward and back, never stays in a hidden one, and nothing warns', async ({ page, browserName }) => {
    const warnings: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'warning' || message.type() === 'error') warnings.push(message.text());
    });
    const heading = () => welcome(page).getByRole('heading', { level: 2 });
    // Everything Tab reaches is in the welcome and can be used: never in a hidden step, never on the page behind.
    const tabStaysInStep = async () => {
      let controls = 0;
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press(tabKey(browserName));
        const reached = await page.evaluate(() => {
          const active = document.activeElement;
          // After the last control the browser's own toolbar takes focus, and the page reports its body.
          if (!active || active === document.body) return 'toolbar';
          // Safari also stops at the dialog itself, because it can scroll.
          if (active.matches('dialog.welcome-dialog')) return 'dialog';
          return active.closest('.welcome-step-active, .welcome-progress') ? 'control' : `outside: ${active.outerHTML.slice(0, 120)}`;
        });
        expect(reached).toMatch(/^(toolbar|dialog|control)$/);
        if (reached === 'control') controls++;
      }
      expect(controls).toBeGreaterThan(0);
    };
    await page.goto('./');
    await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name }).check();
    // Forward with the mouse, back with the arrow, forward with the keyboard.
    await page.getByTestId('welcome-continue').click();
    await expect(heading()).toHaveText(en.welcome.introTitle);
    await expect(heading()).toBeFocused();
    await tabStaysInStep();
    await page.getByTestId('welcome-continue').click();
    await expect(heading()).toHaveText(en.goal.title);
    await expect(heading()).toBeFocused();
    await tabStaysInStep();
    await page.getByTestId('welcome-continue').click();
    await expect(heading()).toHaveText(en.welcome.startTitle);
    await expect(heading()).toBeFocused();
    await tabStaysInStep();
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    await expect(heading()).toHaveText(en.goal.title);
    await expect(heading()).toBeFocused();
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    await expect(heading()).toHaveText(en.welcome.introTitle);
    await expect(heading()).toBeFocused();
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    await expect(heading()).toHaveText(en.welcome.title);
    await expect(heading()).toBeFocused();
    await tabStaysInStep();
    await page.getByTestId('welcome-continue').focus();
    await page.keyboard.press('Enter');
    await expect(heading()).toHaveText(en.welcome.introTitle);
    await page.getByTestId('welcome-continue').focus();
    await page.keyboard.press('Space');
    await expect(heading()).toHaveText(en.goal.title);
    await page.getByTestId('welcome-continue').focus();
    await page.keyboard.press('Enter');
    await expect(heading()).toHaveText(en.welcome.startTitle);
    await option(page, en.welcome.importTitle).focus();
    await page.keyboard.press('Enter');
    await expect(welcome(page)).toHaveCount(0);
    // Closing hands focus to the screen the start opened.
    await expect(page.locator('main#main')).toBeFocused();
    expect(warnings.filter((text) => /aria-hidden|focus|inert/i.test(text))).toEqual([]);
  });

  test('a double-click on Continue does not choose a way to begin', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name }).check();
    await page.getByTestId('welcome-continue').click();
    await page.getByTestId('welcome-continue').click();
    await page.getByTestId('welcome-continue').dblclick();
    await expect(welcome(page)).toHaveAttribute('data-step', '4');
    expect(await meta(page)).not.toHaveProperty('onboarding');
  });

  test('the goal opens on 5, keeps another choice when going back, and is saved at the end', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.de.name }).check();
    await page.getByTestId('welcome-continue').click();
    await page.getByTestId('welcome-continue').click();
    const goal = welcome(page).getByRole('group', { name: en.goal.label });
    await expect(goal.getByRole('radio')).toHaveCount(3);
    await expect(goal.getByRole('radio', { name: en.goal.perDay(5) })).toBeChecked();
    await goal.getByRole('radio', { name: en.goal.perDay(10) }).check();
    await page.getByTestId('welcome-continue').click();
    await welcome(page).getByRole('button', { name: en.welcome.back }).click();
    await expect(goal.getByRole('radio', { name: en.goal.perDay(10) })).toBeChecked();
    expect(await meta(page)).not.toHaveProperty('dailyGoal');
    await page.getByTestId('welcome-continue').click();
    await option(page, en.welcome.scratchTitle).click();
    await expect(welcome(page)).toHaveCount(0);
    expect(await meta(page)).toMatchObject({ dailyGoal: 'steady' });
  });

  test('a reload before the last step starts over, with nothing saved', async ({ page }) => {
    await chooseGerman(page);
    await page.reload();
    await expect(welcome(page)).toHaveAttribute('data-step', '1');
    expect(await meta(page)).not.toHaveProperty('onboarding');
  });

  test('A1 Essentials opens as a full list, with meanings in the app language, and the app is no longer empty', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('radio', { name: 'Türkçe' }).check();
    await welcome(page).getByRole('group', { name: tr.welcome.learning }).getByRole('radio', { name: tr.lang.de.name }).check();
    await toStart(page);
    // It asks first, as everywhere else; Cancel leaves the welcome where it was, with nothing saved.
    await option(page, tr.welcome.starterTitle).click();
    const confirm = page.getByRole('dialog', { name: tr.starter.names.a1 });
    await expect(confirm).toContainText(tr.starter.note);
    await confirm.getByRole('button', { name: tr.common.cancel }).click();
    await expect(confirm).toHaveCount(0);
    await expect(option(page, tr.welcome.starterTitle)).toBeFocused();
    expect(await meta(page)).not.toHaveProperty('onboarding');
    await option(page, tr.welcome.starterTitle).click();
    await confirm.getByTestId('starter-add').click();
    await expect(welcome(page)).toHaveCount(0, SET_ADDED);
    await expect(page.locator('h1')).toHaveText(tr.starter.names.a1);
    await showAll(page, tr.common.more);
    await expect(page.getByText('kadın, eş')).toBeVisible();
    expect(await meta(page)).toMatchObject({ learningLanguage: 'de', onboarding: { via: 'welcome' } });
    await page.goto('./#/');
    await expect(page.getByTestId('home-workspace')).not.toHaveText(tr.home.workspace(0));
    await expect(page.getByRole('link', { name: tr.home.smartReview })).toBeVisible();
    // Added once: neither Home nor Collections offers it again.
    await expect(page.getByRole('button', { name: tr.starter.homeOffer })).toHaveCount(0);
    await page.goto('./#/collections');
    // The real list, once: the offer it stood in for is gone.
    await expect(page.getByRole('link', { name: new RegExp(tr.starter.names.a1) })).toHaveCount(1);
    await expect(page.getByRole('button', { name: new RegExp(tr.starter.names.a1) })).toHaveCount(0);
  });

  test('Import my words opens the import', async ({ page }) => {
    await chooseGerman(page);
    await option(page, en.welcome.importTitle).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#\/import$/);
  });

  test('an English learner starts with the English A1 Essentials, and chooses the meaning language', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.en.name }).check();
    await toStart(page);
    // The same three ways, in the same order, as for German.
    await expect(option(page, en.welcome.starterTitle)).toHaveClass(/btn-primary/);
    await expect(option(page, en.welcome.importTitle)).not.toHaveClass(/btn-primary/);
    await option(page, en.welcome.starterTitle).click();
    const confirm = page.getByRole('dialog', { name: en.starter.names.a1 });
    await expect(confirm.getByTestId('starter-add')).toBeDisabled();
    expect(await meta(page)).not.toHaveProperty('onboarding');
    await confirm.getByRole('radio', { name: 'Türkçe' }).check();
    await confirm.getByTestId('starter-add').click();
    await expect(welcome(page)).toHaveCount(0, SET_ADDED);
    await expect(page.locator('h1')).toHaveText(en.starter.names.a1);
    await showAll(page, en.common.more);
    await expect(page.getByText('günaydın')).toBeVisible();
    expect(await meta(page)).toMatchObject({ learningLanguage: 'en', onboarding: { via: 'welcome' } });
  });

  test('an English learner may start from scratch, with nothing added', async ({ page }) => {
    await page.goto('./');
    await welcome(page).getByRole('group', { name: en.welcome.learning }).getByRole('radio', { name: en.lang.en.name }).check();
    await toStart(page);
    await option(page, en.welcome.scratchTitle).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator('h1.today-title')).toHaveText(en.home.title);
    await expect(page.getByTestId('home-workspace')).toHaveText(en.home.workspace(0));
    expect(await meta(page)).toMatchObject({ learningLanguage: 'en' });
  });

  test('started from scratch, A1 Essentials is still offered on Home and in Collections', async ({ page }) => {
    await chooseGerman(page);
    await option(page, en.welcome.scratchTitle).click();
    await expect(welcome(page)).toHaveCount(0);
    await page.goto('./#/collections');
    await expect(page.getByRole('button', { name: new RegExp(en.starter.names.a1) })).toBeVisible();
    await page.goto('./#/');
    await page.getByRole('button', { name: en.starter.homeOffer }).click();
    const dialog = page.getByRole('dialog', { name: en.starter.names.a1 });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'English' })).toBeChecked();
    await dialog.getByTestId('starter-add').click();
    await expect(page.locator('h1')).toHaveText(en.starter.names.a1, SET_ADDED);
    await expect(page.getByText('apple', { exact: true })).toBeVisible();
  });
});

test.describe('a learner who has settled', () => {
  test('is never welcomed, keeps German and the interface language unsaved, even with no words at all', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('h1.today-title')).toHaveText(en.home.title);
    await expect(welcome(page)).toHaveCount(0);
    expect(await meta(page)).toMatchObject({ learningLanguage: 'de', onboarding: { via: 'welcome' } });
    expect(await savedLocale(page)).toBeNull();
    await page.reload();
    await expect(welcome(page)).toHaveCount(0);
  });
});
