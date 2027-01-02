/**
 * The Content Security Policy of the published pages. GitHub Pages sends no headers of ours, so each page carries its
 * policy in a <meta>, placed first in <head> because it only covers what follows it. The browser then loads and
 * contacts nothing but what is listed: even injected code could send no words elsewhere.
 *
 * It is added when building, never to the development server, whose live reload needs more than the app does.
 */
import { createHash } from 'node:crypto';

const PAGE = {
  'default-src': "'none'",
  'script-src': "'self'",
  'style-src': "'self'",
  'img-src': "'self'",
  'font-src': "'self'",
  // Forms are handled by scripts and never sent anywhere.
  'form-action': "'none'",
  'base-uri': "'none'",
};

export const SITE_POLICY = PAGE;

export const APP_POLICY = {
  ...PAGE,
  // The dictionaries, and the project that holds the accounts (src/account/project.ts): asked only by whoever signs in.
  'connect-src': "'self' https://ditvewenwnnlrxaddqzu.supabase.co",
  // The service worker and PDF.js.
  'worker-src': "'self'",
  'manifest-src': "'self'",
  // Recordings.
  'media-src': 'https://upload.wikimedia.org',
};

const CHARSET = /<meta charset="utf-8"\s*\/?>/iu;
const hashes = (html, tag) =>
  [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'giu'))]
    // A script with a src is a file, and JSON-LD is data that never runs.
    .filter(([, attributes, text]) => text && !/\ssrc=|application\/ld\+json/iu.test(attributes))
    .map(([, , text]) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);

/** Adds the policy to a finished page. Its own inline scripts and styles are allowed by their exact text, and no others. */
export function withPolicy(html, policy) {
  if (!CHARSET.test(html)) throw new Error('The page has no charset to put its security policy after');
  const inline = { 'script-src': hashes(html, 'script'), 'style-src': hashes(html, 'style') };
  const content = Object.entries(policy).map(([name, sources]) => [name, sources, ...new Set(inline[name])].join(' ')).join('; ');
  return html.replace(CHARSET, (charset) => `${charset}<meta http-equiv="Content-Security-Policy" content="${content}">`);
}
