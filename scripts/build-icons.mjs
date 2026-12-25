// Draws every app icon from public/icons/vosli-mark.svg. Run with: node scripts/build-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const DIR = new URL('../public/icons/', import.meta.url);
const CREAM = '#F7F5F1';
const mark = readFileSync(new URL('vosli-mark.svg', DIR), 'utf8').trim().replace(/^<svg[^>]*>|<\/svg>$/g, '');

/** radius in the 512 grid; scale leaves room around the fox (maskable icons may be cropped to a circle). */
const icon = (radius, scale) => {
  const offset = (512 * (1 - scale)) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${radius}" fill="${CREAM}"/><g transform="translate(${offset} ${offset}) scale(${scale})">${mark}</g></svg>`;
};

const rounded = icon(96, 0.8);
writeFileSync(new URL('icon.svg', DIR), `${rounded}\n`);

/**
 * The browser tab's icon. The fox is exactly 14 of a tab's 16 pixels wide, so its sides fall on whole pixels, and the
 * eyes are heavier and set on the pixel grid, or they would blur away. Nothing else differs from the mark.
 */
const heavier = (from, to) => {
  if (!mark.includes(from)) throw new Error(`The mark no longer has ${from}: draw the favicon's eyes again.`);
  return (svg) => svg.replace(from, to);
};
const small = [
  heavier('<circle cx="174" cy="214" r="24"', '<circle cx="179" cy="217" r="28"'),
  heavier('M311 221c13-18 41-18 54 0', 'M306 224c13-18 41-18 54 0'),
  heavier('stroke-width="20"', 'stroke-width="28"'),
].reduce((svg, change) => change(svg), mark);
const [FOX_WIDTH, FOX_MIDDLE] = [356, 247];
const scale = 448 / FOX_WIDTH;
const place = (middle) => (256 - middle * scale).toFixed(1);
writeFileSync(new URL('favicon.svg', DIR), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="${CREAM}"/><g transform="translate(${place(256)} ${place(FOX_MIDDLE)}) scale(${scale.toFixed(4)})">${small}</g></svg>\n`);

const browser = await chromium.launch();
for (const [file, size, svg] of [
  ['icon-192.png', 192, rounded],
  ['icon-512.png', 512, rounded],
  ['apple-touch-icon.png', 180, icon(0, 0.8)],
  ['icon-maskable-512.png', 512, icon(0, 0.68)],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
  writeFileSync(new URL(file, DIR), await page.screenshot({ omitBackground: true }));
  await page.close();
}
await browser.close();
