import { readFileSync } from 'node:fs';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { APP_POLICY, withPolicy } from './scripts/csp.mjs';
import { NOTICES_FILE, thirdPartyNotices } from './scripts/third-party-notices.mjs';
import { BASE, SITE_URL } from './site/address.ts';

/** The characters the basic Fira Sans files are for, as the package lists them. */
const { latin: BASIC_LATIN }: { latin: string } = JSON.parse(readFileSync(new URL('./node_modules/@fontsource/fira-sans/unicode.json', import.meta.url), 'utf8'));

/**
 * The package's styles for one alphabet name no range, so every file would be fetched at once. The basic file now answers
 * for its own characters and for accents it can combine, such as Vietnamese ones, which the package's range leaves
 * out. The extended file, imported before it, is fetched only for what is left. All files are precached. The .woff
 * copies go, as every browser that runs the app reads woff2.
 */
function withFontRange(css: string, file: string): string {
  const range = file.includes('/latin-ext-') ? 'U+0-10FFFF' : `${BASIC_LATIN},U+0300-036F,U+1E00-1EFF`;
  const changed = css.replace(/, url\([^)]+\.woff\) format\('woff'\);/, `;\n  unicode-range: ${range};`);
  if (changed === css) throw new Error(`Fira Sans styles changed shape: ${file}`);
  return changed;
}

/** The one version number of Vosli, app and website. The database, backups and the scheduler count their own. */
const { version: VERSION }: { version: string } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Relative base and hash routes let the app run from any static host path. It is published in app/, below the website
// (site/), so its service worker and its installed window cover /app/ only. `vite preview` shows both together, at
// the address they are published at.
export default defineConfig(({ isPreview }) => ({
  base: isPreview ? BASE : './',
  appType: isPreview ? 'mpa' : 'spa',
  define: {
    // Marks stored dictionary results, which only hold for the build that made them.
    __BUILD_ID__: JSON.stringify(String(Date.now())),
    __SITE_URL__: JSON.stringify(SITE_URL),
    __APP_VERSION__: JSON.stringify(VERSION),
  },
  // Minifying drops the notices of bundled packages, and their licenses ask that they ship with the code.
  build: { outDir: isPreview ? 'dist' : 'dist/app', target: 'es2022', license: { fileName: NOTICES_FILE } },
  plugins: [
    preact(),
    thirdPartyNotices(),
    {
      name: 'vosli:font-ranges',
      enforce: 'pre',
      transform: (code, id) => (/@fontsource\/fira-sans\/latin-(ext-)?\d+\.css$/.test(id) ? withFontRange(code, id) : null),
    },
    {
      name: 'vosli:address',
      transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', SITE_URL),
    },
    {
      name: 'vosli:policy',
      apply: 'build',
      // Last, so it sees the page as it is published. The service worker lists the page after it is written.
      transformIndexHtml: { order: 'post', handler: (html) => withPolicy(html, APP_POLICY) },
    },
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Vosli',
        short_name: 'Vosli',
        description: 'Add the words you want to learn, organize them into collections and practice them your way.',
        lang: 'en',
        dir: 'ltr',
        categories: ['education'],
        id: './',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        background_color: '#F7F5F1',
        theme_color: '#F7F5F1',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // PDF.js's worker is .mjs and over the 2 MiB default once counted with a margin, and the dictionary's
      // forms file is larger still. PDF import and word checks must work offline.
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,woff2,svg,png,txt}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // The app has one page and hash routes, so no other address may open it: an unknown one goes to the server,
        // which answers with the website's 404 page. What follows a ? is ignored, so ?lang= also opens offline.
        navigateFallback: null,
        ignoreURLParametersMatching: [/./],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // These need PostgreSQL: npm run test:backend.
    exclude: ['tests/backend/**'],
  },
}));
