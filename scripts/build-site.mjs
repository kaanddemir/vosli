/**
 * Builds the website in site/ with Astro and copies it into dist/, around the app in dist/app/. Astro empties its
 * own output folder on every build, so it writes to site/dist: neither build can remove the other's files. The copied
 * pages get their security policy.
 *
 * For maintenance (MAINTENANCE in site/address.ts) the website goes into a folder of its own, dist-maintenance/. The app is never built there, so publishing that folder cannot publish the app.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAINTENANCE } from '../site/address.ts';
import { SITE_POLICY, withPolicy } from './csp.mjs';

const ROOT = join(import.meta.dirname, '..');
const SITE = join(ROOT, 'site');
const BUILT = join(SITE, 'dist');
const DIST = join(ROOT, MAINTENANCE ? 'dist-maintenance' : 'dist');
const APP = 'app';
/** For search results and home screens. The website shows the app's own. */
const ICONS = ['icon-192.png', 'apple-touch-icon.png'];

if (!existsSync(join(SITE, 'node_modules', 'astro'))) {
  console.error('The website’s packages are missing. Run: npm ci --prefix site');
  process.exit(1);
}
const { status } = spawnSync('npm', ['run', 'build'], { cwd: SITE, stdio: 'inherit', shell: process.platform === 'win32' });
if (status !== 0) process.exit(status ?? 1);
if (existsSync(join(BUILT, APP))) throw new Error('The website must not have a page at /app/: that is the app’s address.');

mkdirSync(DIST, { recursive: true });
for (const name of readdirSync(DIST)) if (name !== APP) rmSync(join(DIST, name), { recursive: true });
cpSync(BUILT, DIST, { recursive: true });
for (const icon of ICONS) cpSync(join(ROOT, 'public', 'icons', icon), join(DIST, 'icons', icon));
for (const page of readdirSync(BUILT, { recursive: true }).filter((name) => name.endsWith('.html'))) {
  const file = join(DIST, page);
  writeFileSync(file, withPolicy(readFileSync(file, 'utf8'), SITE_POLICY));
}
