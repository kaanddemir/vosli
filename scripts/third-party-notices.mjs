/**
 * Completes the license notices that ship with the build, as plain text so they are precached and open offline.
 *
 * Vite lists the npm packages it bundles (`build.license`). This adds what it cannot see: libraries inside PDF.js, the
 * service worker's Workbox code, and the build tools' own helpers. License texts are copied unchanged, from the
 * installed package where it has them, otherwise from `scripts/data/licenses`, taken from:
 *   fira-sans.txt  https://github.com/google/fonts/blob/main/ofl/firasans/OFL.txt (the npm package's copy names the wrong owner)
 *   core-js.txt    https://github.com/zloirock/core-js/blob/v3.51.0/LICENSE
 *   brotli.txt     https://github.com/mozilla/pdf.js/blob/v6.5.438/external/brotli/LICENSE_BROTLI
 *   pdfjs-sources.txt  the notices in PDF.js's src/core/flate_stream.js, src/shared/murmurhash3.js, src/core/jpg.js and
 *                      src/shared/util.js at v6.5.438; the published build drops them
 * After an update of PDF.js, check its `external` folder, those files and its core-js version again; `tests/licenses.test.ts` pins both.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
export const NOTICES_FILE = 'third-party-licenses.txt';
/** Vosli's own copyright and what its license does not cover, as the READMEs say it. It opens the file, since no README ships with a build. */
const OWN = `## Vosli

Copyright (c) 2026-2027 Kaan Demir
Source code: https://github.com/kaanddemir/vosli
SPDX-License-Identifier: AGPL-3.0-only

Vosli's own code is free software under the GNU Affero General Public License, version 3 only. It comes WITHOUT ANY WARRANTY. The full text is in LICENSE.txt.

The name, the logo and the fox are not covered by that license, and all rights in them are reserved. This includes the slogan, the app icons, the sharing images and the drawings of the fox in the source files. You may pass them on in an unmodified copy of Vosli and use the name to say where a work comes from. A modified version needs its own name, logo and artwork and must not suggest that it is Vosli or endorsed by it.

The Google logo in the sign-in button belongs to Google.`;

const read = (path) => readFileSync(join(ROOT, path), 'utf8').trim();
const kept = (name) => read(`scripts/data/licenses/${name}.txt`);
const installed = (name, file = 'LICENSE') => read(`node_modules/${name}/${file}`);
const version = (name) => JSON.parse(installed(name, 'package.json')).version;
const section = (title, ...texts) => `## ${title}\n\n${texts.join('\n\n')}\n`;

const FIRA = '## @fontsource/fira-sans - ';
/** The notice inside the font files themselves (version 4.203, name table), which is newer than the license file's. */
const FIRA_EMBEDDED = 'Digitized data copyright 2012-2016, The Mozilla Foundation and Telefonica S.A.';
const DEXIE = '## dexie - ';

/** Replaces one section of Vite's list. A missing one means the list changed shape, and must stop the build. */
function edit(sections, start, change) {
  const at = sections.findIndex((text) => text.startsWith(start));
  if (at < 0) throw new Error(`No section "${start}" in the license list`);
  sections[at] = change(sections[at]);
}

/** Vite's own license is the first part of its file; the rest covers tools that never reach the app. */
const viteLicense = () => {
  const text = installed('vite', 'LICENSE.md');
  const end = text.indexOf('# Licenses of bundled dependencies');
  if (end < 0) throw new Error('Vite’s license file changed shape');
  return text.slice(text.indexOf('MIT License'), end).trim();
};

export function completeNotices(listed) {
  const sections = listed.split(/^(?=## )/m).slice(1).map((text) => `${text.trim()}\n`);
  edit(sections, FIRA, (text) => section(text.slice(3, text.indexOf('\n')), `Copyright notice inside the font files:\n${FIRA_EMBEDDED}\n\nLicense file:`, kept('fira-sans')));
  edit(sections, DEXIE, (text) => `${text}\nNOTICE\n\n${installed('dexie', 'NOTICE')}\n`);
  const pdf = (name) => installed('pdfjs-dist', `wasm/LICENSE_${name}`);
  // The last one writes sw.js itself; the others are the runtime it loads.
  const workbox = ['workbox-core', 'workbox-precaching', 'workbox-routing', 'workbox-strategies', 'workbox-build'];
  const loader = '@trickfilm400/rollup-plugin-off-main-thread';
  sections.push(
    section('core-js - 3.51.0 (MIT), inside PDF.js', kept('core-js')),
    section('Brotli decoder (MIT), inside PDF.js', kept('brotli')),
    section('qcms (MIT), inside PDF.js', pdf('QCMS'), pdf('PDFJS_QCMS')),
    section('OpenJPEG (BSD-2-Clause), inside PDF.js', pdf('OPENJPEG'), pdf('PDFJS_OPENJPEG')),
    section('PDFium JBIG2 decoder (BSD-3-Clause and Apache-2.0), inside PDF.js', pdf('JBIG2'), pdf('PDFJS_JBIG2')),
    section('Other code (Apache-2.0), inside PDF.js', kept('pdfjs-sources')),
    section(`${workbox.join(', ')} - ${version('workbox-core')} (MIT)`, installed('workbox-core')),
    section(`${loader} - ${version(loader)} (Apache-2.0), the module loader in sw.js`, installed(loader)),
    section(`vite-plugin-pwa - ${version('vite-plugin-pwa')} (MIT)`, installed('vite-plugin-pwa')),
    section(`vite - ${version('vite')} (MIT)`, viteLicense()),
    section(`rolldown - ${version('rolldown')} (MIT)`, installed('rolldown')),
  );
  return `# Licenses

${OWN}

# Third-Party Licenses

Vosli ships with the font and software below. Each keeps its own license, copied here unchanged. The dictionary and pronunciation data have their own notices.

${sections.join('\n')}`;
}

/** The same list for the dev server, which bundles nothing: the app is bundled once in memory and nothing is written. */
async function devNotices() {
  const { build } = await import('vite');
  const { default: preact } = await import('@preact/preset-vite');
  // Stands in for vite-plugin-pwa's module, which brings workbox-window into the real build.
  const pwaRegister = {
    name: 'vosli:pwa-register',
    resolveId: (id) => (id === 'virtual:pwa-register' ? '\0pwa-register' : null),
    load: (id) => (id === '\0pwa-register' ? "import { Workbox } from 'workbox-window'; export const registerSW = () => new Workbox('');" : null),
  };
  const { output } = await build({
    root: ROOT,
    base: './',
    configFile: false,
    logLevel: 'silent',
    define: { __BUILD_ID__: '"dev"' },
    plugins: [preact(), pwaRegister],
    build: { target: 'es2022', write: false, license: { fileName: NOTICES_FILE } },
  });
  return completeNotices(String(output.find((file) => file.fileName === NOTICES_FILE).source));
}

/** Runs once the files are written and before the service worker lists them, so all notices are precached. */
export const thirdPartyNotices = () => ({
  name: 'vosli:third-party-notices',
  /** These files are made by the build. Without this the dev server answers their links with the app itself. */
  configureServer(server) {
    let notices;
    const serve = (path, text) =>
      server.middlewares.use(path, (_request, response, next) => {
        text().then((body) => {
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(body);
        }, next);
      });
    serve('/LICENSE.txt', async () => readFileSync(join(ROOT, 'LICENSE'), 'utf8'));
    serve(`/${NOTICES_FILE}`, () => (notices ??= devNotices()));
  },
  writeBundle({ dir }) {
    const file = join(dir, NOTICES_FILE);
    writeFileSync(file, completeNotices(readFileSync(file, 'utf8')));
    copyFileSync(join(ROOT, 'LICENSE'), join(dir, 'LICENSE.txt'));
  },
});
