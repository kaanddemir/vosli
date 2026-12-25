import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { completeNotices } from '../scripts/third-party-notices.mjs';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const listed = '# Licenses\n\nIntro\n\n## @fontsource/fira-sans - 5.3.0 (OFL-1.1)\n\nGoogle Inc.\n\n## dexie - 4.4.7 (Apache-2.0)\n\nApache text\n\n## preact - 11.1.1 (MIT)\n\nPreact text\n';

describe('the third-party notices', () => {
  const notices = completeNotices(listed);

  it('keep every listed package, name the font’s real owner and add Dexie’s NOTICE', () => {
    expect(notices.slice(0, notices.indexOf('## dexie'))).not.toContain('Google Inc.');
    expect(notices).toContain('Copyright (c) 2012-2015, The Mozilla Foundation and Telefonica S.A.');
    expect(notices).toContain('Digitized data copyright 2012-2016, The Mozilla Foundation and Telefonica S.A.');
    expect(notices).toContain('Apache text');
    expect(notices).toContain('Preact text');
    expect(notices).toContain(read('node_modules/dexie/NOTICE').trim());
  });

  it('carry the texts Vite cannot see, unchanged', () => {
    for (const file of ['scripts/data/licenses/fira-sans.txt', 'scripts/data/licenses/core-js.txt', 'scripts/data/licenses/brotli.txt', 'node_modules/workbox-core/LICENSE', 'node_modules/vite-plugin-pwa/LICENSE', 'node_modules/rolldown/LICENSE', ...['QCMS', 'PDFJS_QCMS', 'OPENJPEG', 'PDFJS_OPENJPEG', 'JBIG2', 'PDFJS_JBIG2'].map((name) => `node_modules/pdfjs-dist/wasm/LICENSE_${name}`)])
      expect(notices, file).toContain(read(file).trim());
  });

  it('cover the service worker: its loader, and Workbox at the version that writes it', () => {
    const loader = 'node_modules/@trickfilm400/rollup-plugin-off-main-thread';
    expect(read(`${loader}/loader.ejs`)).toContain('Copyright 2018 Google Inc.');
    expect(notices).toContain(read(`${loader}/LICENSE`).trim());
    expect(notices).toContain(`rollup-plugin-off-main-thread - ${JSON.parse(read(`${loader}/package.json`)).version} (Apache-2.0)`);
    const versions = ['core', 'precaching', 'routing', 'strategies', 'build'].map((name) => JSON.parse(read(`node_modules/workbox-${name}/package.json`)).version);
    expect(new Set(versions).size).toBe(1);
  });

  it('name the authors whose notices the published PDF.js drops, at the version they were read from', () => {
    for (const owner of ['1996-2003 Glyph & Cog, LLC', '2014 Opera Software ASA', '(C) 2011 notmasteryet', '2013 Adobe Systems Incorporated']) expect(notices).toContain(owner);
    expect(JSON.parse(read('node_modules/pdfjs-dist/package.json')).version).toBe('6.5.438');
  });

  it('stop the build when a corrected package is no longer listed', () => {
    expect(() => completeNotices('## preact - 11.1.1 (MIT)\n\nText\n')).toThrow('fira-sans');
  });

  it('cover exactly what the installed PDF.js contains', () => {
    const code = ['pdf.mjs', 'pdf.worker.mjs'].map((file) => read(`node_modules/pdfjs-dist/legacy/build/${file}`)).join('\n');
    expect(new Set([...code.matchAll(/core-js\/blob\/v([\d.]+)\/LICENSE/g)].map((match) => match[1]))).toEqual(new Set(['3.51.0']));
    expect([...new Set([...code.matchAll(/^;\/\/ \.\/external\/([^/]+)\//gm)].map((match) => match[1]))].sort()).toEqual(['brotli', 'jbig2', 'openjpeg', 'qcms']);
  });
});

it('Sources & Licenses names every license the recordings use', () => {
  const shown = /license="(CC BY-SA, [^"]+)"/.exec(read('src/ui/screens/SourcesScreen.tsx'))![1]!.split(', ');
  const used = ['de', 'en'].flatMap((language) => read(`public/pronunciation/${language}/credits.txt`).split('\n').filter((line) => line.startsWith('L\t')).map((line) => line.split('\t')[2]!));
  // Public domain is no license; versions and countries stand on each word's page.
  const families = new Set(used.filter((name) => name !== 'Public domain').map((name) => name.replace(/ \d.*$/, '')));
  expect([...families].sort()).toEqual([...shown].sort());
});
