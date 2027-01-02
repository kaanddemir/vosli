import { ORIGIN } from '../address';
import type { Lang } from './i18n';

/** Every address inside the site starts here, so a move changes only site/address.ts. */
const base = import.meta.env.BASE_URL;

export const PAGES = ['home', 'privacy'] as const;
export type Page = (typeof PAGES)[number];
export const pagePath = (lang: Lang, page: Page) => `${base}${lang === 'en' ? '' : `${lang}/`}${page === 'home' ? '' : 'privacy/'}`;
/** The full address, for search engines and shared links. */
export const pageUrl = (lang: Lang, page: Page) => ORIGIN + pagePath(lang, page);
/** Opens the app. Someone new there is welcomed in this language; everyone else keeps the one they use. */
export const openApp = (lang: Lang) => appPath(lang === 'en' ? '' : `?lang=${lang}`);
/** Opens the app at its way to sign in. It is the app that signs in; the website holds no session and asks nobody. */
export const signIn = (lang: Lang) => `${openApp(lang)}#/sign-in`;
/** The app's own files. */
export const appPath = (file = '') => `${base}app/${file}`;
export const asset = (file: string) => `${base}${file}`;
