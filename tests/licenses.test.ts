import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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

describe('Vosli’s own license', () => {
  it('is the unchanged AGPL, version 3', () => {
    // The text as gnu.org publishes it. The license itself allows no change.
    expect(createHash('md5').update(read('LICENSE')).digest('hex')).toBe('eb1e647870add0502f8f010b19de32af');
  });

  it('is named in every package, on the license page and in the READMEs', () => {
    for (const folder of ['', 'site/']) {
      expect(JSON.parse(read(`${folder}package.json`)).license, folder).toBe('AGPL-3.0-only');
      expect(JSON.parse(read(`${folder}package-lock.json`)).packages[''].license, folder).toBe('AGPL-3.0-only');
    }
    expect(read('src/ui/screens/SourcesScreen.tsx')).toContain('license="GNU AGPL 3.0"');
    for (const file of ['README.md', 'README.tr.md', 'README.de.md']) expect(read(file), file).toMatch(/Copyright \(c\) 2026-2027 Kaan Demir · \[AGPL-3\.0-only\]\(LICENSE\)/u);
  });

  it('leaves out the brand, in the README and in what ships with a build', () => {
    const shipped = completeNotices(listed);
    for (const part of ['Copyright (c) 2026-2027 Kaan Demir', 'SPDX-License-Identifier: AGPL-3.0-only', 'WITHOUT ANY WARRANTY', 'LICENSE.txt']) expect(shipped).toContain(part);
    const brand = 'all rights reserved. This includes the slogan, the app icons, the sharing images and the drawings of the fox in the source files. You may pass them on in an unmodified copy of Vosli and use the name to say where a work comes from. A modified version needs its own name, logo and artwork and must not suggest that it is Vosli or endorsed by it.';
    expect(read('README.md')).toContain(brand);
    expect(shipped).toContain(brand.slice(brand.indexOf('This includes')));
    for (const [file, words] of [['README.tr.md', 'tüm hakları saklıdır'], ['README.de.md', 'alle Rechte vorbehalten']] as const) expect(read(file), file).toContain(words);
  });

  it('is told apart from the fox in every file that draws it', () => {
    const drawn = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((path) => /^(?:src|site\/src|site\/public|public|design)\/.*\.(?:tsx?|astro|svg)$/u.test(path) && /277\.3 405\.8|<FoxHead/u.test(read(path)));
    expect(drawn.length).toBeGreaterThan(10);
    for (const path of drawn) expect(read(path), path).toMatch(/not covered by the software license[^\n]*README\.md/u);
  });

  it('is met by every library that ships with the app', () => {
    const packages = Object.entries(JSON.parse(read('package-lock.json')).packages as Record<string, { dev?: boolean; license?: string }>);
    const shipped = new Set(packages.filter(([path, { dev }]) => path && !dev).map(([, { license }]) => license));
    expect([...shipped].sort()).toEqual(['Apache-2.0', 'BSD-3-Clause', 'MIT', 'OFL-1.1']);
  });
});

it('Sources & Licenses names every license the recordings use', () => {
  const shown = /license="(CC BY-SA, [^"]+)"/.exec(read('src/ui/screens/SourcesScreen.tsx'))![1]!.split(', ');
  const used = ['de', 'en'].flatMap((language) => read(`public/pronunciation/${language}/credits.txt`).split('\n').filter((line) => line.startsWith('L\t')).map((line) => line.split('\t')[2]!));
  // Public domain is no license; versions and countries stand on each word's page.
  const families = new Set(used.filter((name) => name !== 'Public domain').map((name) => name.replace(/ \d.*$/, '')));
  expect([...families].sort()).toEqual([...shown].sort());
});
