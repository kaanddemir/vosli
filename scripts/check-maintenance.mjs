/**
 * Fails if anything of the app is in the website built without it: its folder, manifest, service worker or code, or a
 * link into it. `npm run build:maintenance` runs it on the folder it built.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** What a website page needs, by ending. The app also has fonts, images and scripts, but in its own folder. */
const KINDS = /\.(?:html|css|js|woff2?|svg|png|webp|xml|txt)$/u;
const WORKER = /^(?:sw|registerSW|workbox-.*)\.js$/u;
const APP_LINK = /(?:href|src|action)=["']?(?:https?:\/\/[^/"']+)?[^"'\s>]*\/app(?=[/?#"'\s>])/u;

/** Everything in the folder that must not be published without the app, in words. */
export function appTraces(folder) {
  if (!existsSync(join(folder, 'index.html'))) return [`${folder} holds no website`];
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  return files.flatMap((file) => {
    const path = file.slice(folder.length).split(sep).filter(Boolean).join('/');
    if (path.startsWith('app/')) return [`${path} is in the app’s folder`];
    if (!KINDS.test(path) || WORKER.test(basename(path))) return [`${path} is no file of the website`];
    if (path.endsWith('.html') && APP_LINK.test(readFileSync(file, 'utf8'))) return [`${path} links to the app`];
    if (/\.(?:html|js)$/u.test(path) && /serviceWorker|rel=["']?manifest/u.test(readFileSync(file, 'utf8'))) return [`${path} installs something`];
    return [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = appTraces(join(import.meta.dirname, '..', 'dist-maintenance'));
  if (found.length > 0) {
    console.error(`Not ready to publish without the app:\n${found.slice(0, 20).map((line) => `  ${line}`).join('\n')}`);
    process.exit(1);
  }
  console.log('dist-maintenance: no trace of the app.');
}
