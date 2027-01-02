import { SITE_URL } from '../../address';

/**
 * Nothing is blocked: a crawler has to open the app and the 404 page to read their noindex. Search engines read this
 * file only at the root of a domain, so it counts once the site has one of its own.
 */
export const GET = () => new Response(`User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);
