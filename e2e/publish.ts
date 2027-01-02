import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { BASE } from '../site/address';

const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8', webmanifest: 'application/manifest+json' };

/** A folder as it is published, answering like GitHub Pages: only files that are there, and the 404 page with its status for the rest. */
export async function publish(published = 'dist') {
  let folder = published;
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    const name = path.slice(BASE.length);
    const file = join(folder, name, name === '' || name.endsWith('/') ? 'index.html' : '');
    const body = path.startsWith(BASE) && existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null;
    if (body === null) return void response.writeHead(404, { 'content-type': 'text/html' }).end(readFileSync(join(folder, '404.html')));
    const type = file.split('.').pop()!;
    response.writeHead(200, { 'content-type': TYPES[type] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}`, stop: () => void server.close(), /** Another deployment takes its place. */ replace: (next: string) => void (folder = next) };
}
