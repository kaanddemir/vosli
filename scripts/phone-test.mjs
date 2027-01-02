/**
 * Serves the built website and app to a phone in the same network, over HTTPS, since signing in, the service worker and
 * an installed app need it. Never used for publishing.
 *
 *   npm run build && node scripts/phone-test.mjs
 *
 * It makes a certificate authority of its own outside the project, good for this computer's name and two weeks alone.
 *
 * What to try, on an iPhone and an Android phone, with Google accounts made for testing and synthetic words. Note the
 * version of the system with the result:
 *   In the browser (Safari, Chrome): signing in, turning back, switching accounts, choosing the wrong person before
 *   deleting, a real deletion, a session of more than an hour.
 *   Installed on the home screen, where an iPhone starts without an account: after Google the app itself is signed in, not
 *   only the browser. Turning back by button and gesture. Closing the app while Google is open and trying anew. Opening
 *   offline, learning, synchronizing later. Signing in anew before deleting.
 * If the installed app does not get the sign-in back, Google as the only way in has to be decided anew.
 *
 * Before: the phone and the computer are in the same network, and the address printed for it is on Supabase's list of
 * allowed addresses, which needs approval. The phone has to trust the certificate:
 *   iPhone: open the certificate's address in Safari and allow the download. Install it in Settings > General > VPN &
 *   Device Management, then turn it on in Settings > General > About > Certificate Trust Settings.
 *   Android: open the address in Chrome, then Settings > Security > Install a certificate > CA certificate.
 * After: remove the certificate or profile from the phone, delete ~/.vosli-phone-test, take the address off Supabase's
 * list and delete the test accounts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { createServer } from 'node:https';
import { homedir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

const DIST = resolve(import.meta.dirname, '../dist');
const [PORT, CA_PORT, DAYS] = [4443, 4480, 14];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.wasm': 'application/wasm' };

if (!existsSync(join(DIST, 'app/index.html'))) throw new Error('Nothing to serve. Run npm run build first.');
const host = `${execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim().toLowerCase()}.local`;

const folder = join(homedir(), '.vosli-phone-test');
const at = (name) => join(folder, name);
const openssl = (...args) => execFileSync('/usr/bin/openssl', args, { stdio: ['ignore', 'ignore', 'pipe'], cwd: folder });
const isGood = () => {
  try {
    openssl('x509', '-in', 'server.crt', '-noout', '-checkend', '3600');
    return readFileSync(at('host'), 'utf8') === host;
  } catch {
    return false;
  }
};
if (!isGood()) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(at('ca.cnf'), `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Vosli phone test\n[v3]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\nnameConstraints=critical,permitted;DNS:${host}\n`);
  writeFileSync(at('server.cnf'), `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${host}\n[v3]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${host}\n`);
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', String(DAYS), '-config', 'ca.cnf', '-keyout', 'ca.key', '-out', 'ca.crt');
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', 'server.cnf', '-keyout', 'server.key', '-out', 'server.csr');
  openssl('x509', '-req', '-sha256', '-days', String(DAYS), '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', 'server.cnf', '-extensions', 'v3', '-out', 'server.crt');
  // Nothing else can ever be signed with what the phone trusts.
  rmSync(at('ca.key'));
  writeFileSync(at('host'), host);
}

createServer({ key: readFileSync(at('server.key')), cert: readFileSync(at('server.crt')) }, (request, response) => {
  let path;
  try {
    path = decodeURIComponent(new URL(request.url, 'https://localhost').pathname);
  } catch {
    return void response.writeHead(400).end();
  }
  const file = resolve(DIST, `.${path}`, path.endsWith('/') ? 'index.html' : '');
  const isThere = file.startsWith(DIST + sep) && existsSync(file) && statSync(file).isFile();
  response.writeHead(isThere ? 200 : 404, { 'content-type': isThere ? (TYPES[extname(file)] ?? 'application/octet-stream') : TYPES['.html'], 'cache-control': 'no-cache' });
  response.end(readFileSync(isThere ? file : join(DIST, '404.html')));
}).listen(PORT);
createHttp((_, response) => response.writeHead(200, { 'content-type': 'application/x-x509-ca-cert', 'content-disposition': 'attachment; filename="vosli-phone-test.crt"' }).end(readFileSync(at('ca.crt')))).listen(CA_PORT);

console.log(`Certificate for the phone:  http://${host}:${CA_PORT}/\nThe app:                    https://${host}:${PORT}/app/\nFor Supabase's redirect list: https://${host}:${PORT}/app/**\nStop with Ctrl+C.`);
