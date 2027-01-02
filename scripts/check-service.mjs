/**
 * Asks the project whether anything needs a look, and fails if so. For .github/workflows/watch.yml; also by hand:
 * `node scripts/check-service.mjs`. It asks with GET, which the database answers in a transaction that can only read.
 * So it hears what was found at the last request of a learner, and says so: it cannot tell how old that is.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const text = readFileSync(new URL('../src/account/project.ts', import.meta.url), 'utf8');
const valueOf = (name) => text.match(new RegExp(`${name} = '([^']+)'`, 'u'))[1];

/** `ok`, `look`, or nothing if no try was answered. */
export async function ask(pause = 10_000) {
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await new Promise((resolve) => setTimeout(resolve, pause));
    const response = await fetch(`${valueOf('PROJECT_URL')}/rest/v1/rpc/health`, { method: 'GET', headers: { apikey: valueOf('PUBLISHABLE_KEY') }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const status = (await response?.json().catch(() => null))?.status;
    if (status === 'ok' || status === 'look') return status;
  }
  return '';
}

export function report(status) {
  if (status === 'ok') return 'The project answers, and nothing needed a look at the last request of a learner. That may be a while ago.';
  if (status === 'look') return 'Something needed a look at the last request of a learner, and may be over by now. In the SQL editor, for what is true at this moment: select * from vosli.alerts(); If that is empty, this ends the warning: select needs_look from vosli.watch();';
  return 'The service does not answer as it should. It may be paused or restricted: look at its dashboard.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = await ask();
  (status === 'ok' ? console.log : console.error)(report(status));
  if (status !== 'ok') process.exitCode = 1;
}
