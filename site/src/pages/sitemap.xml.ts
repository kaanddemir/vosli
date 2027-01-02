import { LANGS } from '../i18n';
import { PAGES, pageUrl } from '../paths';

/** Every page meant for search. The app and the 404 page are not among them. No dates: a wrong one is worse than none. */
export const GET = () => {
  const urls = PAGES.flatMap((page) => LANGS.map((lang) => `  <url><loc>${pageUrl(lang, page)}</loc></url>\n`));
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('')}</urlset>\n`);
};
