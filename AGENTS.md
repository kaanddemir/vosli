# AGENTS.md

Development rules for Vosli, a personal vocabulary app that works fully on the device, without an account. [README.md](README.md) covers the product and setup, [docs/synchronization.md](docs/synchronization.md) accounts and the cloud. Code comments and tests hold the details.

## Never break these

- **Learner data comes first.** Never silently delete or rewrite words, review history, cards or collections.
- **Only Smart Review schedules.** No other study mode writes cards.
- **Never reveal a hidden answer** through text, audio, styling, `title` or `aria-*`.
- **The app works offline and without an account.** Without an account, playing a recording is its only network request. Accounts and synchronization stay optional. Add no tracking or text-to-speech.
- **Never commit, push, tag or release without explicit approval.** Nothing deploys by itself: a deployment is started by hand and needs approval too.

## Architecture

| Area | Holds | Rule |
| --- | --- | --- |
| `src/core/` | Logic | No storage, DOM or UI imports |
| `src/core/languages/` | Language modules | Rules of a single language belong here |
| `src/data/` | Database, backups, starter sets | The UI reads and writes through it, never through Dexie directly |
| `src/core/sync/`, `src/data/sync/` | Merging, synchronization engine | Names no language and no service; the cloud is reached only through `Transport` |
| `src/account/` | Signing in, session, when synchronization runs | Only `service.ts` talks to Supabase. Only `state.ts`, `session.ts` and `return.ts` load without an account; reach the rest through `loadControl()` |
| `src/dictionary/`, `src/pdf/`, `src/audio/` | Word checks, PDF reading, playback | Dictionaries, PDF.js and recording lists load only when needed |
| `supabase/migrations/` | Database and functions of the cloud: a baseline and what follows it | Only added to, never edited |
| `src/ui/` | Preact components and hooks | Reuse `List`, `WordList`, `Modal`, `PopoverButton` and `Icon` before adding new ones |
| `src/i18n/`, `src/styles/` | Interface text, styles | No hardcoded text; visual values come from `tokens.css` |
| `site/` | Astro website with its own packages | Never loads app code or reads learner data |
| `scripts/` | Data, build and icon tools | The data tools generate the text files in `public/dictionary/` and `public/pronunciation/`; never edit those by hand |

The website is published at the root and the app in `/app/`, which is all its service worker covers. Everything needed offline must be in the files Workbox precaches (`vite.config.ts`).

## Languages

A learning language (`de`, `en` or `other`) is a separate workspace.

- Never link, merge or deduplicate across languages. Data functions take the language explicitly.
- Never infer the learning language from the interface language, or the reverse.
- Shared code names no language. Ask `src/core/languages/capabilities.ts` what a language has, and reach its rules through `rulesOf(language)`.
- `other` holds every remaining language. Never guess which one a word is in, and load no dictionary, recordings or starter sets for it.
- `identityKey()` decides whether two entries are the same word, and `src/core/meanings.ts` whether two meanings are. Do not compare them any other way.
- Dictionary checks only warn; they never change a word.
- Saved choices in local storage that belong to a learning language carry its code.
- Mark learner text with `textIn(wordLang(…))` or `textIn(meaningLang(…))`, for direction and screen readers.
- To add a language, extend `LEARNING_LANGUAGES` and follow the compiler. Add its data and licenses, and offer only the tools that suit it.

## Data and backups

- Schema 1 and backup format 1 are the baseline of 1.0.0. Append to `MIGRATIONS` in `src/data/schema.ts` and never edit a released entry. Every backup from this format on must keep restoring.
- The database is `vosli-data`. Never open, change or delete an older one named `vosli` or `vosli-library`, nor by code one that does not open.
- Ids come from `newId()`. Read history in order of `at`, then `id`, never in order of storage.
- `src/core/records.ts` alone judges ids, moments, places in an order and broken text, and `src/core/limits.ts` how long a text and how large a record may be. Nothing is cut to fit. No `maxLength` on fields: it cuts pasted text in silence.
- A restore refuses what it does not know, merges nothing and replaces every table in one transaction. A new `meta` key goes into `META_KEYS` in `backupRules.ts`.
- An export is read back with the restore rules before it counts as a backup.
- Changes that belong together happen in one transaction. A write that leaves no timestamp in its record, such as a removal or rename, calls `noteUnsaved` in it, or the backup reminder misses it.
- A favorite changes `favoritedAt` and never `updatedAt`.
- The answers as typed are never stored, only what came of them.
- Ask for persistent storage only after the learner saves something.
- Browser storage belongs to one web address. Changing the app's address leaves every word behind.

## Synchronization

Read [docs/synchronization.md](docs/synchronization.md) before changing `src/core/sync/`, `src/data/sync/`, `src/account/` or `supabase/`. It decides on merging, accounts, security, the limits of Free and Pro and how the cloud is looked after. Always:

- Without an account: no Supabase code, no request, and an empty `sync` table.
- Every write to learner data notes its change in `sync`, in the same transaction. `noteChanges` does this below Dexie; only the engine, restoring and resetting go past it with `quietly`. `sync` is never in `TABLE_NAMES` or a backup.
- Compare with the last agreed version, never by clocks alone. Answers and resets of both sides always stay, and what cannot be reconciled is held for the learner.
- Never take a failed request for an ended session, and never sign out or remove words without the learner's choice.
- Usage limits make synchronization wait. They never drop data, limit the number of words, or touch learning or exporting.
- No session may reach a table of the cloud. Every way in begins with `vosli.enter`, and every write goes through `vosli.write`. `vosli.plan()` and `vosli.limits()` alone hold the limits.
- In SQL, look records up by key and never join a request with the library. An `update` or `delete` without `where` fails on the project, though not in the local tests. A rule for records changes in `src/core/` and in SQL together.
- Check the linked project before every remote command (`supabase/.temp/project-ref`), and use synthetic data only. Migrations, settings and `vacuum full` need approval. Never reset the project or run `config push`.
- Google is the only way in and is asked for the email address alone.

## Scheduling and study

| Mode | Writes |
| --- | --- |
| Smart Review | Cards and `scheduled` logs |
| Free Practice, typing | `practice` logs |
| Listening, cards, test | Nothing |

- Outside Smart Review, cards change only when a word is deleted, an edit makes old answers worthless (`affectedTracks`), data is restored or reset, wrong dates are repaired, or synchronization merges two devices.
- Only `src/core/scheduling/fsrs.ts` imports ts-fsrs. Its version and FSRS-6 are pinned. Raise `SCHEDULER_VERSION` when Vosli counts days or grades differently, and never rewrite stored cards or logs for it.
- `at` is a moment, `day` the study day it counted for where it was given. Never work out the day of an old answer from this device's clock. Study days turn at 04:00 local time (`src/core/studyDay.ts`).
- An edit that starts a studied card over adds a `reset` entry to `reviewLogs`. A card is its answers since its last reset (`src/core/scheduling/replay.ts`); one its history does not explain is kept as it is. A reset is no answer: whatever counts, lists or grades answers leaves it out.
- Records dated ahead by a wrong clock move only after the learner confirms today's date, and a backup is offered first.
- A word is asked in one track per day, learning steps aside. `article` needs a language with articles and starts after an article mistake in Smart Review.
- New words are shown before they are asked, unless practice shows they are familiar. Showing one records nothing.
- Smart Review holds back words the dictionary flags until they have a started card, unless the learner includes them, and never asks a disputed article.
- A slip can be corrected once and counts as Hard; a wrong word or article is Again.
- The daily goal is a target and never holds back due cards. Counts come from `reviewLogs` and are never stored, and past days keep the goal they had. No streaks, praise or guilt.

## Interface and design

- `tr.ts` defines the shape of the interface texts; `en.ts` (default) and `de.ts` match it. Update all three. Turkish uses *sen*, German *du*.
- Texts for learners are short and plain: what happens, why, and what they can choose. No names of cookies, tables or protocols.
- Read `t` while rendering, never at module level. Pass counts as numbers and format with `format.ts`. Never inflect a learner's word.
- Keep the brand: "Your words. Your way.", a personal vocabulary app for any language, and the fox as it is drawn.
- Extend the existing look: warm neutrals, one red accent, Fira Sans. No redesign unless asked.
- Check light and dark, 320 px to desktop, and 200% text size. Sizes that hold text use `rem`.
- Use real buttons and links, with visible focus, keyboard access and labels. Honor `prefers-reduced-motion` and forced colors.
- Use `useBusy` for work that switching the learning language would lose.

## Website

- `site/address.ts` is the only place in the code for the public address. Build links with `site/src/paths.ts`; the app links back with `websiteUrl`.
- `en.ts` in `site/src/i18n/` defines the shape for `tr.ts` and `de.ts`. The colors in `site/src/styles/tokens.css` match the app's.
- Links to the app carry `?lang=`, which only suggests a language and never changes a saved one.
- The demonstration on the home page stores and sends nothing.
- The deployment asks what to publish. Production, the default, is the website and the app. Maintenance is the website alone: `npm run build:maintenance` builds it into `dist-maintenance/`, and `scripts/check-maintenance.mjs` stops it if anything of the app is in it. It runs only with `maintenance` typed as confirmation. `MAINTENANCE` in `site/address.ts` marks every place that differs.
- Maintenance closes the website's ways into the app and nothing else. Installed apps go on, also offline, keep their words and synchronize; a broken version is replaced by a new one, never by maintenance. It adds no `noindex`, no file below `/app/` and above all no service worker there.
- Pages carry `noindex` unless `VOSLI_INDEX=true`, which only the deployment sets. The app and the 404 page always carry it. Add new pages to `PAGES`.
- `robots.txt` must not block pages with `noindex`, or search engines never see the mark.
- Sharing images have sources in `design/og/` and exports in `site/public/og/`; change both.

## Privacy and licenses

- Vosli's own code is `AGPL-3.0-only`, in every package of this repository. `LICENSE` is never edited. What it does not cover, such as the name, the logo and the fox, stands in the READMEs and in `scripts/third-party-notices.mjs`; change them together. A file that draws the fox points to the README. New libraries have to be compatible with the license.
- Any change to storage, network requests or hosting updates the website's privacy page in all three languages and `PRIVACY.md`, which holds the English text.
- Published pages may load only what `scripts/csp.mjs` lists. Add a source there only when Vosli needs it, never `unsafe-inline`, `unsafe-eval` or a wildcard.
- Recordings load from Wikimedia Commons without cookies (`crossOrigin`) and are never stored. Use only confirmed recordings from the word's own language, and never guess a file name.
- Show `SpeakerButton` only when it cannot give away an answer.
- A new source or dependency needs approval and its credit in `SourcesScreen`; a data source also goes into the three READMEs, briefly and in the same style. After a data update, change its date in the matching `LICENSE.txt`.
- Copy license texts and citations unchanged. If `tests/licenses.test.ts` fails, review the license before changing the test.
- Keep ESDB at size 80 or below and without Australian English; its license depends on it.
- Starter sets are Vosli's own selection. Never copy a published word list. A word appears in only one set of its language.
- Starter words are added only when the learner agrees. Changing a set never changes collections already added.

## Commands

Use Node.js 24. Install both packages with `npm ci` and `npm ci --prefix site`.

| When | Run |
| --- | --- |
| Every code change | `npm run typecheck`, `npm run build`, `npx vitest run tests/<file>.test.ts` |
| Interaction or layout | `npx playwright test e2e/<file>.spec.ts --project=chromium` |
| `supabase/`, `src/account/` | `npm run test:backend`: the functions, then whole devices in browsers. Needs `brew install postgresql@17 postgrest` |
| Before a release | `npm run verify`: everything but the backend, in every browser. Then `npm run test:backend` |

- Never weaken, skip or delete a test to make it pass. Fix the cause or report it.
- Browser tests use `e2e/library.ts` for the database, `e2e/layout.ts` for measuring and `e2e/cloud.ts` for accounts. None reaches the real project.
- Run `npm run audio:sync` only when asked, and never two at once. Builds, the dev server and CI never contact Wikimedia Commons. Keep the check results in `scripts/data/`; they take long to rebuild.

## Git and releases

- `package.json` alone holds the version of app and website; the app reads it from there. Schema, backup format and scheduler have their own numbers.
- Deployment is `.github/workflows/deploy.yml`, started by hand on `main` alone. Workflows hold no secrets, and only its last job may write. `browsers.yml` runs every browser before a release. The custom domain is a GitHub setting, so add no `CNAME` file.
- Never force-push or rewrite history without explicit approval.
- Never commit secrets, learner backups, dumps, audio, scratch files or the local PDF samples.
- Change only what the task needs, and keep the three READMEs equivalent.
- Finish by reporting what changed, which checks ran and any failures.
