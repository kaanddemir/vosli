import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { PROJECT_URL } from '../src/account/project';
import { APP_POLICY, SITE_POLICY, withPolicy } from '../scripts/csp.mjs';

const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const page = (rest: string) => `<!doctype html><html><head><meta charset="utf-8" />${rest}</head></html>`;

test('allows nothing broad, and only the accounts and recordings from anywhere else', () => {
  const app = Object.values(APP_POLICY).join(' ');
  expect(`${app} ${Object.values(SITE_POLICY).join(' ')}`).not.toMatch(/unsafe|\*|data:|blob:|http:/u);
  expect(app.match(/https:\S+/gu)).toEqual(expect.arrayContaining([PROJECT_URL, 'https://upload.wikimedia.org']));
  expect(app.match(/https:\S+/gu)).toHaveLength(2);
  expect(APP_POLICY['connect-src']).toBe(`'self' ${PROJECT_URL}`);
  expect(Object.values(SITE_POLICY).join(' ')).not.toContain('https:');
});

test('allows a page’s own inline code by its text, before anything loads', () => {
  const html = withPolicy(page('<script type="module">go()</script><script src="./a.js"></script><script type="application/ld+json">{}</script><style>a{}</style>'), SITE_POLICY);
  expect(html).toContain(`script-src 'self' ${hash('go()')};`);
  expect(html).toContain(`style-src 'self' ${hash('a{}')};`);
  expect(html).not.toContain(hash('{}'));
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'));
  expect(() => withPolicy('<html></html>', SITE_POLICY)).toThrow();
});

test('only the job that publishes may publish', () => {
  const [before, deploy] = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').split('\n  deploy:\n');
  expect(before).not.toMatch(/: write/u);
  expect(deploy).toMatch(/pages: write\n\s+id-token: write/u);
});
