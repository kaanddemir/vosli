import { defineConfig } from 'astro/config';
import { BASE, ORIGIN } from './address';

export default defineConfig({
  site: ORIGIN,
  base: BASE,
  output: 'static',
  trailingSlash: 'always',
  i18n: { locales: ['en', 'tr', 'de'], defaultLocale: 'en' },
  devToolbar: { enabled: false },
});
