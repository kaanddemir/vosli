import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { appTraces } from '../scripts/check-maintenance.mjs';

let folder: string;
beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), 'vosli-maintenance-'))));
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function put(path: string, text = '') {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
}
function website() {
  put('index.html', '<a href="#try">Try</a><a href="/privacy/">Privacy</a><a href="https://github.com/kaanddemir/vosli">Code</a>');
  put('privacy/index.html', '<p>Vosli is an app.</p>');
  put('_astro/Landing.css');
  put('robots.txt');
}

test('a website without the app may be published', () => {
  website();
  expect(appTraces(folder)).toEqual([]);
});

test('an empty or missing folder is no website', () => {
  expect(appTraces(folder)).toHaveLength(1);
  expect(appTraces(join(folder, 'missing'))).toHaveLength(1);
});

test.each(['app/index.html', 'app/assets/main.js', 'manifest.webmanifest', 'sw.js', 'registerSW.js', 'workbox-1a2b3c.js', '_astro/pdf.worker.mjs', 'data.wasm'])('%s stops the publication', (path) => {
  website();
  put(path);
  expect(appTraces(folder)).toEqual([expect.stringContaining(path)]);
});

test.each(['<a href="/app/">Open</a>', '<a href="/app/?lang=tr">Aç</a>', '<a href=/app>Open</a>', '<a href="../app/">Open</a>', '<a href="https://vosli.app/app/#x">Open</a>', '<link rel="icon" href="/app/icons/icon-192.png">', '<link rel="manifest" href="/site.json">', '<script>navigator.serviceWorker.register("/x.js")</script>'])('a page with %s stops the publication', (html) => {
  website();
  put('tr/index.html', html);
  expect(appTraces(folder)).toEqual([expect.stringContaining('tr/index.html')]);
});

test('the deployment builds and uploads the app only where production was chosen', () => {
  const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const steps = [
    "      - run: npm run build:maintenance\n        if: inputs.mode == 'maintenance'\n",
    "      - run: npm run build\n        if: inputs.mode == 'production'\n",
    "          path: ${{ inputs.mode == 'production' && 'dist' || 'dist-maintenance' }}\n",
  ].map((step) => deploy.indexOf(step));
  expect(steps[0]).toBeGreaterThan(0);
  expect(steps).toEqual(steps.toSorted((a, b) => a - b));
  // No second build or upload beside them.
  expect(deploy.match(/run: npm run build|upload-pages-artifact|^ +path:/gmu)).toHaveLength(4);
  // This build is what looks for traces of the app, in the folder it wrote and the deployment uploads.
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
  expect(scripts['build:maintenance']).toBe('VOSLI_MAINTENANCE=true node scripts/build-site.mjs && node scripts/check-maintenance.mjs');
});
