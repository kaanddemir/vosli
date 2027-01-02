import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/**
 * How the browser tests measure a screen: whether it fits, at which text size, and what the accessibility scan finds.
 * Each measurement returns what is wrong, so a failed test names it.
 */

/**
 * Waits until nothing on screen is still moving. What a click starts can begin a frame later: a dialog opens after
 * the next paint and only then fades in, so this looks again after every wait, until a frame passes with nothing
 * running. A scan in the middle of a fade would measure colors that are only half there. An endless animation, such as
 * a loading sign, is not waited for.
 */
export const settled = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const moving = () => document.getAnimations().filter((animation) => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity);
    await frames();
    for (let running = moving(); running.length > 0; running = moving()) {
      await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
      await frames();
    }
  });

/** The key that moves to the next control. On a Mac, Safari's plain Tab passes over buttons and radios; Option+Tab stops at them. */
export const tabKey = (browserName: string): string => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];

/**
 * What the accessibility scan finds once the screen is still: each broken rule with the elements that break it.
 * Whole pages are held to WCAG. A part of one (`within`) is held to every rule axe has.
 */
export async function accessibilityProblems(page: Page, { within, except, everyRule = within !== undefined }: { within?: string; except?: string; everyRule?: boolean } = {}): Promise<string[]> {
  await settled(page);
  const scan = new AxeBuilder({ page });
  if (within) scan.include(within);
  if (except) scan.exclude(except);
  if (!everyRule) scan.withTags(WCAG);
  return (await scan.analyze()).violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => `${node.target} ${node.any[0]?.message ?? ''}`.trim()).join(', ')}`);
}

/** How far the page can be scrolled sideways, in pixels. It never should be. */
export const sidewaysScroll = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** How far the page can be scrolled down, in pixels. */
export const downScroll = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

/**
 * Anything past the screen edge, or text that spills out of its box. Rows ending in an icon button overhang
 * by half its unused tap area on purpose, so the icon lines up with the content edge; that overhang is allowed.
 */
export const overflowing = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const opticalOverhang = (el: Element) => {
      const button = el.querySelector('.page-actions .icon-btn, .practice-bar .icon-btn');
      if (!button || !button.getBoundingClientRect().width) return 0;
      return (button.getBoundingClientRect().width - (button.querySelector('svg')?.getBoundingClientRect().width ?? 0)) / 2;
    };
    return [...document.querySelectorAll('body *')]
      .filter((el) => !el.closest('.visually-hidden, .skip-link') && !el.matches('input, option, svg, svg *'))
      .filter((el) => {
        const box = el.getBoundingClientRect();
        const pastEdge = box.width > 0 && box.right > document.documentElement.clientWidth + 0.5;
        const spills = !el.matches('select, textarea') && el.scrollWidth > el.clientWidth + 1 + opticalOverhang(el) && getComputedStyle(el).display !== 'inline';
        return pastEdge || spills;
      })
      .map((el) => `${el.tagName}.${el.className}`);
  });

/** Sets the size of normal text, 16 px as browsers have it, on this page and every one opened after it. */
export async function setTextSize(page: Page, px: number): Promise<void> {
  const apply = (size: number) => {
    const set = () => (document.documentElement.style.fontSize = size === 16 ? '' : `${size}px`);
    if (document.documentElement) set();
    addEventListener('DOMContentLoaded', set);
  };
  await page.addInitScript(apply, px);
  await page.evaluate(apply, px);
}

/** A window size and a text size to measure a screen at. */
export type Size = readonly [width: number, height: number, text?: number];

/** Runs a measurement at each size without opening the page again, and names the size for its messages. */
export async function atEachSize(page: Page, sizes: readonly Size[], measure: (size: string, dimensions: { width: number; height: number; text: number }) => Promise<void>): Promise<void> {
  for (const [width, height, text = 16] of sizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate((px) => (document.documentElement.style.fontSize = px === 16 ? '' : `${px}px`), text);
    await settled(page);
    await measure(`${width}×${height}${text === 16 ? '' : `, ${text}px text`}`, { width, height, text });
  }
}
