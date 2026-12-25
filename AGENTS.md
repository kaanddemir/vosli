# AGENTS.md

Engineering guide for Vosli, a personal vocabulary app that stores learner data on the device. [README.md](README.md) covers the product and setup. Code comments and tests hold the details; this file holds the rules that are easy to break.

## Non-negotiables

- **Learner data comes first.** Never silently delete or rewrite words, review history, cards or collections.
- **Released migrations are frozen.** Append a new entry to `MIGRATIONS` in `src/data/schema.ts`; never edit an old one.
- **Older backups must keep restoring.** Never edit `src/data/backupV1.ts`.
- **Only Smart Review schedules.** See [Scheduling](#scheduling-and-study-modes).
- **Never reveal a hidden answer**, whether through text, audio, styling, `title` or `aria-*`.
- **The app works offline.** Pronunciation playback is the only network call at runtime. Do not add a server, account, tracking or text-to-speech.
- **Builds, the dev server and CI never contact Wikimedia Commons.** Run `npm run audio:sync` only when explicitly asked, and never two at once.
- **Never commit or push without explicit approval.** A push to `main` deploys the app.

## Architecture

| Area | Where | Rule |
| --- | --- | --- |
| Logic | `src/core/` | No storage, DOM or UI imports |
| Persistence | `src/data/` | Components read and write through these modules; add no direct Dexie queries to the UI |
| Interface | `src/ui/` | Hooks and function components. Reuse `List`, `WordList`, `Modal`, `PopoverButton`, `Icon` before adding new ones |
| Interface text | `src/i18n/` | See [Interface language](#interface-language) |
| Styles | `src/styles/` | `tokens.css` is the only source of visual values |
| Audio | `src/audio/` | One recording index per language, one shared player |
| Data tools | `scripts/` | Generate the files in `public/dictionary/` and `public/pronunciation/`; never edit those by hand |

Everything needed offline must be in the build output that Workbox precaches (`vite.config.ts`).

## Data and Backups

- **Transactions:** changes that belong together happen in one transaction. A restore replaces every table in one, then the app reloads.
- **Backups:** `exportBackupText` reads an export back with the restore rules before it counts as a backup. Damaged data is still saved to a file, with a warning, and does not update the last backup time.
- **Backup reminder:** it depends on changes no backup holds. A write that leaves no timestamp in its record, such as a removal or a rename, calls `noteUnsaved` in its own transaction. Add new kinds of change to `tests/backup-reminder.test.ts`.
- **Persistent storage:** request it after the learner saves something, never at startup.
- **Vocabulary identity:** `identityKey()` in `src/core/identity.ts` decides whether two entries are the same word. Duplicate checks and imports use it, always within one language.

## Learning Languages

A learning language (`de`, `en` or `other`) is a separate workspace. It is unrelated to the interface language: never infer one from the other.

- **Isolation:** never link, merge or deduplicate across languages. Data functions take the language explicitly, and writes refuse cross-language links (`LanguageMismatchError`).
- **Capabilities:** ask `hasArticles` or `hasResources` (`src/core/learningLanguage.ts`) instead of comparing language codes. "Not German" does not mean English.
- **Switching:** screens are keyed by workspace. Use `useBusy` for work a switch would lose, such as a session, an import or an unsaved edit.

| Language | Rules |
| --- | --- |
| German | The only language with articles, plurals, article colors and the `article` track. Case matters |
| English | Own spelling check and answer rules. American and British variants both count, with a note |
| Other | One workspace for all remaining languages. Never ask, guess or name which one a word is in. No dictionary, recordings, listening or Essentials, and none of their files load. Text is compared only by `src/core/neutral.ts` |

- **Markup:** mark learner text with `textIn(wordLang(…))` or `textIn(meaningLang(…))` so that direction and screen readers work. The interface stays left to right.
- **Adding a language:** keep its identity, validation, answer rules, data files and licenses separate. Do not make articles or gender universal. Offer only question types that suit it, and extend shared code only when that language needs it.

### Dictionary checks

- `loadValidator(language)` gives every language's check one `Validate` type. Checks only warn; they never change a word.
- English warns only about likely slips and names in lowercase, never about unknown words.
- Smart Review holds back flagged words until they have a started card, and never asks a disputed article.
- Keep ESDB at size 80 or below and without Australian English. Both limits keep its license simple.

### Pronunciation

- A word is looked up only in its own language's index. Never guess a file name or use an unconfirmed recording.
- Show `SpeakerButton` only while the word is visible or after the answer is revealed. Listening questions are the exception: the recording is the question.
- Never store audio in IndexedDB, caches or backups.
- English recordings must be confirmed as American or British. Words said two ways, such as *lead*, get no new recording. The rules are in `scripts/english-audio.mjs`; read a word's entries before adding it to `ONE_MEANT`.
- A rebuild keeps existing English recordings that Commons still confirms.

### Essentials

- The sets in `src/data/starterSets/` are Vosli's own selection and meanings. Never copy an exam provider's list or a source without clear permission. References are in `entry.ts`.
- Nothing is added without the learner's agreement. Changing a set never changes lists already added.
- A word appears in only one set of its language. When sets change, update `SIZES` in `src/data/starter.ts` and run `tests/starter-sets.test.ts`.

## Scheduling and Study Modes

| Mode | Writes |
| --- | --- |
| Smart Review | Cards and `scheduled` logs |
| Free Practice (typing) | `practice` logs, never cards |
| Listening, Flashcards, Test | No logs, no cards |

Outside Smart Review, cards change only when a word is deleted, an edit makes old answers worthless (`affectedTracks`), or a backup restore or reset replaces the data.

- **FSRS:** `src/core/scheduling/fsrs.ts` is the only module that imports ts-fsrs. Its version and FSRS-6 are pinned on purpose. Keep it language-agnostic, and never rewrite stored cards or logs for a new `SCHEDULER_VERSION`.
- **Tracks:** `de_tr` is word to meaning and `tr_de` meaning to word, in every language; the names are historical. `article` is German only and starts after an article mistake in Smart Review (`missedArticle`).
- **Study days** turn at 04:00 local time (`src/core/studyDay.ts`), both for due dates and for the days given to FSRS. Keep the two together. A word is asked in one track per study day, learning steps aside.
- **New words** are shown before they are asked, unless Free Practice shows they are familiar (`unfamiliarWords`). The introduction itself records nothing.
- **Second chance:** a slip can be corrected once before anything is saved, and counts as Hard. A wrong word or wrong article is Again. The rules are in `src/core/scheduling/rating.ts`.
- **Daily goal:** a target, never a limit; it does not hold back due cards. Counts come from `reviewLogs` and are never stored. Every number about the next session comes from `nextSession`. Past days keep the goal they had (`src/core/goalHistory.ts`); never fill in missing ones.
- **No pressure:** no streaks, praise or guilt.

## Interface Language

- The interface is in English (default), Turkish and German. `tr.ts` defines the shape that `en.ts` and `de.ts` must match. No hardcoded interface text in components.
- Read `t` while rendering, never at module level, or a language change will not reach it.
- Pass counts as numbers so each language can pluralize. Format numbers and dates with `format.ts`.
- Insert a learner's word exactly as saved; never inflect it.
- German uses the informal *du*, Turkish *sen*.
- The interface language never affects vocabulary, comparison, answers or schedules.

## Design and Accessibility

- **Brand:** "Your words. Your way." Describe Vosli as a personal vocabulary app, not as a German or English app. The winking fox is the logo; do not redraw it.
- **Look:** warm neutrals, one red accent, Fira Sans, restrained surfaces. Extend existing patterns; no redesigns or new visual styles unless asked.
- **Imagery:** Berlin belongs to German, British and American buildings to English, and no recognizable single place to Other.
- **Themes:** check light and dark. `tests/tokens.test.ts` checks contrast.
- **Layout:** mobile first, from 320 px to desktop and at 200% text size. Sizes that hold text use `rem`.
- **Access:** real buttons and links, visible focus, full keyboard use, correct labels and live regions, adequate tap targets.
- **Motion:** short and purposeful. Honor `prefers-reduced-motion` and forced colors.

If installed, the skills `apple-design`, `emil-design-eng`, `break-ui` and `mobile-native` can help with interface work.

## Sources and Licenses

- A new source or dependency needs its credit on the Sources & Licenses page (`SourcesScreen`) and, for data sources, in both READMEs.
- Copy license texts and citations unchanged. Link custom terms instead of summarizing them.
- `third-party-licenses.txt` is generated at build time (`scripts/third-party-notices.mjs`). If `tests/licenses.test.ts` fails after an update, review the license before changing the test.
- After a data update, change its date in the matching `LICENSE.txt` and both READMEs.

## Development

Use Node.js 24. Scripts are in `package.json`.

- **Every code change:** `npm run typecheck`, `npm run build` and the focused tests, such as `npx vitest run tests/<file>.test.ts`.
- **Interaction or layout changes:** `npx playwright test e2e/<file>.spec.ts --project=chromium`. Do not run the full browser suite for small edits.
- **Tests:** never weaken, skip or delete one to make it pass. Fix the cause or report it.
- **Dependencies:** few and pinned. Ask before adding one.
- **Scope:** change only what the task needs. Keep both READMEs in step.
- **Never commit** dumps, audio, scratch files, lock files of a sync, or local PDF samples (`tests/fixtures/local`).
- **Git:** never force-push or rewrite history without explicit authorization.
- **Finish** by reporting what changed, which checks ran and any failures.
