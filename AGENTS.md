# AGENTS.md

Guidance for AI coding agents working on Vosli. For what the app does and how to set it up, see [README.md](README.md).

## Project Overview

Vosli is a vocabulary learning app. Learners study **German, English or Other** (the *learning language*, one workspace each; Other holds words of any language) and enter their own meanings. The UI is **English (default), Turkish or German** (the *interface language*). Both are chosen in Settings and apply without a reload; the learning language is also chosen on first start. Reset all data keeps a valid interface language and otherwise starts in English.

- Words are added by hand or imported (pasted text, CSV, text-based PDF) with a preview, then organized into favorites and collections.
- Study modes: **Free Practice** (typing, listening, cards, multiple-choice Test) and **Smart Review** (FSRS-6).
- Words are checked against their own language's offline dictionary, which only advises. Pronunciation plays human recordings from Wikimedia Commons: German, and American or British English.
- No server or account. Data lives in IndexedDB, backs up to one JSON file, and the app works offline as an installable PWA.
- Stack: Preact, TypeScript, Vite, vite-plugin-pwa, Dexie, ts-fsrs, PDF.js; Vitest, Playwright and axe for tests.

## Architecture

| Area | Where | Rules |
| --- | --- | --- |
| Pure logic | `src/core/` | No storage, DOM or UI imports. Identity, validation, dictionary lookup, practice answers and selection, scheduling. |
| Persistence | `src/data/` | Dexie database (`db.ts`), migrations (`schema.ts`), backups, repositories. UI reads and writes through these modules; no new direct Dexie queries in components. |
| UI | `src/ui/` | Screens in `screens/`, shared pieces in `components/`. Reuse `List`, `WordList`, `Modal`, `PopoverButton`, `Icon` and similar before writing new ones. |
| Text | `src/i18n/` | All interface text; see **Interface text** below. |
| Styles | `src/styles/tokens.css`, `src/styles/app.css` | Tokens are the only source of visual values. |
| Audio | `src/audio/` | Pronunciation index (one per learning language) and the shared player. |

- **Preact + TypeScript:** hooks and function components. Keep strict types; `npm run typecheck` must stay clean.
- **Interface text:** `tr.ts` (Turkish, and the shape every language must match), `en.ts` (US English), `de.ts` (German, informal du), `strings.ts` (the live `t`), `locale.ts` (the saved choice), `format.ts` (numbers and dates, always in the device's time zone).
  - No hardcoded interface text in components. Every key exists in every language; counts are passed as numbers so each language pluralizes them.
  - A learner's word goes into a sentence exactly as saved (`der Apfel`): German templates quote it („…“) or put it after a colon, never re-inflect it.
  - Read `t` while rendering, never at module level, or a language change will not reach it.
- **Vite + PWA:** Workbox precaches the build output, including `public/dictionary/<language>/*.txt` and `public/pronunciation/<language>/*.txt`. Everything the app needs offline must be in the build; the only runtime network call is pronunciation playback.
- **Dexie/IndexedDB:** schema changes are a new entry appended to `MIGRATIONS` in `src/data/schema.ts`; never edit a released migration. Backups (`src/data/backup.ts`) check the schema version and must keep reading older ones: a v1 backup is checked by the frozen rules in `src/data/backupV1.ts` (never edit it), converted to German, then checked by the current rules. A restore replaces every table in one transaction, then the app reloads.
- **Learning languages:**
  - Data: words, groups and sources carry `language: 'de' | 'en' | 'other'` (`src/core/learningLanguage.ts`). Word identity and source file hash are unique per language (`[language+identityKey]`, `[language+fileHash]`). Cards, logs, memberships and import rows follow their word or source. Data functions take the language explicitly; writes refuse cross-language links (`LanguageMismatchError`). `meta` holds `learningLanguage` and `onboarding` (`src/data/learningMeta.ts`).
  - UI: `useLearningLanguage()` (`src/ui/workspace.ts`) gives the open workspace; screens are keyed by it. Saved sessions and settings are per language (`src/ui/practiceStorage.ts`). A switch waits while a study session, an import or an unsaved edit is open. Settings asks before switching (`WorkspaceSwitcher`); the welcome and a backup restore do not.
  - Ask `hasArticles` and `hasResources` (dictionary, recordings, starter set) rather than naming languages. `ResourceLanguage` is `de | en`; "not German" never means English.
  - **Other** is one generic workspace, not a language: never ask, guess or name which language a word is. It has no dictionary, spelling rules, articles, letter keys, recordings, listening or starter set, and loads none of their files.
    - Its text is compared only by `src/core/neutral.ts`: second encodings, direction marks, punctuation and capitals are set aside; accents, vowel signs and all other letters count. These rules and its import separators apply to Other alone.
    - Its text gets `lang=""` and `dir="auto"` through `textIn(wordLang(…))` and `textIn(meaningLang(…))`; use them for any learner text. The interface itself stays left to right.
  - German only: article colors, the article choice and letters, article checks, Article/Plural import columns (`columnRolesFor`, `draftsFor`).
  - Per-workspace visuals: Home's scene (`HomeScene`) is one street with three skylines around the same fox, with shared plots, windows and center roof: Berlin for German, Britain and America side by side for English, building styles from many regions and no single place for Other. Nothing decorates the top of Home.
  - Empty places (`EmptyFox`) show the fox behind what the screen is about, one scene each for words, collections, favorites, no search results, no words to study and nothing due. Only the Dictionary's book differs: ä/ß, A/Z, plain lines for Other. Errors and missing pages stay plain.
- **Starter sets:** A1, A2 and B1 Essentials for German and for English, one file each in `src/data/starterSets/`, loaded only when a set is added (`src/data/starter.ts`, `StarterDialog`). Collections offers every set not yet added, in no required order; the welcome and an empty Home offer A1 only. Nothing is added until the learner agrees.
  - Meanings: German in English or Turkish, English in Turkish or German. The dialog always asks which; it opens on the interface language where the set has it, otherwise on none.
  - Selection and meanings are Vosli's own. Never pick words from an exam provider's list or a source without clear permission. The references and their citations are in `entry.ts`, the READMEs and Sources & Licenses.
  - English words are never earlier than their CEFR-J level, except the few everyday ones named in `entry.ts`. German levels are a guide: no openly licensed German list has CEFR levels.
  - A word stands in one set of its language only. Words may share a meaning only where a note in parentheses tells them apart (`o (erkek)`, `o (kadın)`). `tests/starter-sets.test.ts` checks all of this, the dictionary checks and the answers; update `SIZES` when a set changes.
  - Changing a set never touches lists learners already added.
- **Vocabulary identity:** `identityKey()` in `src/core/identity.ts` decides when two rows are the same word (lemma, article, optional sense tag; case-sensitive), within one learning language. Duplicate detection and imports go through it.
- **FSRS:** `src/core/scheduling/fsrs.ts` is the only module that imports ts-fsrs. The scheduler version is pinned on purpose. Cards are scheduled per word and track: `de_tr` (word to meaning), `tr_de` (meaning to word) and, German only and only after a mistake with it, `article`. The track names are historical and also used for English.
  - Days are the learner's own study days, turning at 04:00 local (`src/core/studyDay.ts`), both for what is due and for the days given to the model; the two must stay together. A review is due all through its day; learning steps keep their exact minutes. `SCHEDULER_VERSION` ends in `v2` since then; `v1` cards and logs are read the same way and never rewritten.
  - A word is asked in one track per study day, learning steps aside, so one answer never gives another away.
- **Daily goal:** `src/core/dailyGoal.ts` (5, 10 or 20 new words; 5 unless changed), one choice for all workspaces, kept in `meta` as `dailyGoal`. Goals once offered (15, 30, unlimited) are never rewritten: they hold until the learner picks another, and Settings names the one in force. It counts words asked for the first time today, per workspace, derived from `reviewLogs` and never stored. It is a target: due cards and the next skills of started words are never held back, and "Learn more" goes past it. The target in force is noted with its date in `meta` as `goalHistory` (`src/core/goalHistory.ts`), at the first start, on a change and with a day's first new word, so a past day keeps its own goal; days from before it was kept have none, and none is ever filled in. Every count of the next session comes from `nextSession` (`src/data/smartReview.ts`). `GoalChoice` (numbers only) is the one control, in the welcome and in Settings.
- **Learning calendar:** `LearningCalendar`, in the review plan, shows a month of study days (`src/core/studyCalendar.ts`) for the open workspace, from `loadLearnedDays` (`src/data/smartReview.ts`), which counts words exactly as the daily goal does. A ring is the day's new words against that day's goal, full from the goal on; new words with no known target get a dot, an empty day nothing. No streaks, totals or praise.
- **Study modes:**
  - Smart Review (`src/data/smartReview.ts`) is the only path that changes cards and writes `scheduled` logs.
    - Teaching: a word never asked before is first shown with its meaning (`IntroStep`), then asked three cards later. The introduction saves and counts nothing. A word last answered right in Free Practice, unhinted and unedited since, skips it (`unfamiliarWords`).
    - Second chance (`secondChance` in `src/core/scheduling/rating.ts`): a typo, capital, umlaut spelling or missing article may be put right once, before anything is saved: Hard when put right, otherwise Again. A synonym is asked for the word meant and then counts in full. A real other word one letter away, a wrong article and a wrong word are Again at once. The first answer is kept as the optional `firstTry` on the log.
    - Summary: words reviewed and words newly met are counted apart; the score is for reviewed words only.
    - Articles (German): the `article` track is introduced only after a mistake. `missedArticle` (`rating.ts`) decides what is one, and `saveReview` then adds an unstudied card, which the next plan introduces. Meaning to word already asks for the article. Existing article cards go on as they were, and mistakes in Free Practice make none.
  - Free Practice writes `practice` logs (history only, no scheduling fields).
  - Listening keeps its results in the round and writes no logs.
  - Card Study is unscored and writes nothing to scheduling.
  - Test (`src/core/practice/choices.ts`, `test.ts`) is read-only: options come only from saved words; its state lives in `sessionStorage`.
- **Language data layout:** one folder or file per learning language code:
  - `public/dictionary/<language>/`: the dictionary and its `LICENSE.txt`.
  - `public/pronunciation/<language>/`: `credits.txt` and `LICENSE.txt`, plus `recordings.txt` for English.
  - `scripts/data/commons-audio-<language>.tsv`: Commons checks (`commonsCachePath` in `scripts/dictionary-audio.mjs`).
  - The build scripts take the `public` folder and write their language's folders. Generated files are never hand-edited.
- **Sources & Licenses** (`#/settings/sources`, `SourcesScreen`): every source, credit and license of the app, for German and English, the same in every workspace. A new data source adds its credit here and in the READMEs. License notices link to the files in the build, so they open offline.
  - Every entry is one `Source`, in one order: name (link), license · author, use, then a last line of links (license texts, citation). Standard licenses show their official name; custom terms are never summarized, only linked in full. What an entry lacks is left out; citations are complete and in their owner's wording.
  - Vosli's own MIT license (`LICENSE.txt`) stays apart from third-party ones. `third-party-licenses.txt` is written at build time: Vite lists the bundled packages, `scripts/third-party-notices.mjs` adds what it cannot see (libraries inside PDF.js, the service worker, the correct Fira Sans notice). License texts are copied unchanged; `tests/licenses.test.ts` fails when an update needs a new check.
- **Dictionary:** sorted text files read by binary search (`src/core/dictionary.ts`), built by `scripts/build-dictionary.mjs` from a Kaikki/Wiktionary dump. It only warns and suggests; it never silently changes a learner's words.
  - `loadValidator(language)` (`src/dictionary/loadDictionary.ts`) gives each language's check behind one `Validate` type: German `src/core/validation.ts`, English `src/core/englishValidation.ts`. Accepted warnings (`dismissalKey`) and the stored result (`flaggedCache.ts`) are per language; German keeps its original keys.
  - English: `public/dictionary/en/words.txt`, built by `scripts/build-english-dictionary.mjs` from a pinned ESDB commit (size 80 and below, no Australian English; both limits keep its license simple). It warns only about likely slips and names written small, never about unknown words. US/UK variants count as correct answers with a note.
  - Smart Review holds back only flagged words with no started card (`heldBack` in `src/data/smartReview.ts`), in every language. A disputed article is still never asked.
- **Pronunciation:**
  - German: recordings are chosen at dictionary build time and stored as tags in `public/dictionary/de/lemmas.txt`.
  - English: `public/pronunciation/en/recordings.txt`, built by `scripts/build-english-audio.mjs`. Rules (`scripts/english-audio.mjs`):
    - Three sources, the first usable one decides: German Wiktionary's English entries (so a word keeps the recording it has), English Wiktionary (the main source, a separate Kaikki file), Commons' American, British and Lingua Libre categories. A Lingua Libre file nobody labelled counts only when its speaker's accent is beyond doubt (`steadySpeakers`).
    - The title, and any Commons redirect target, must say the word; Commons and the editors' labels must agree on American or British English; American first. Weak, dated and non-native forms are left out.
    - A word in the shipped list keeps its recording while Commons confirms it (`keptChoices`), so a rebuild only adds.
    - A spelling said two ways (`lead`, `record`), and its forms, get no new recording. `ONE_MEANT` lists the few whose second word hardly anyone means; read a word's entries before adding it.
    - Only words in the English dictionary or Essentials. `tests/english-audio-data.test.ts` checks the shipped lists and Essentials coverage.
  - Each language has its own index, and a word is only looked up in its own language's (`AUDIO_FILES` in `src/audio/audioIndex.ts`).
  - Playback streams from Commons through one shared player (`src/audio/pronunciation.ts`), only after a tap on `SpeakerButton`; switching workspace stops it. No TTS, no audio caching, no guessed filenames.
- **Commons metadata sync:** `npm run audio:sync` (`scripts/sync-commons-audio.mjs`, logic in `scripts/commons-sync.mjs`) is an explicit, rate-limited, resumable command that writes `scripts/data/commons-audio-de.tsv` under a lock; `-- --language en --wiktionary <english.jsonl.gz>` checks English recordings and their Commons categories into `commons-audio-en.tsv`. Builds read these files offline and leave unconfirmed recordings silent.

## Adding New Learning Languages

**Current implementation:** German and English, plus Other for everything else. Only `de` may have articles or `article` cards. German-specific: articles (`der`/`die`/`das`), gender, the `article` track, noun capitalization, German answer checking, the dictionary format and Commons `De-` recording names. English has no articles, and has its own spelling check and its own answer rules (case-insensitive with a note, apostrophes kept).

**Guidelines for when that work is requested:**

- Do not assume German grammar applies elsewhere; articles and gender must not become required fields or universal tracks.
- Keep language-specific rules (identity, validation, answer checking, dictionary parsing) apart from shared functionality (collections, imports, backups, scheduling, UI shell).
- Account for other scripts, capitalization rules (or none), inflection and pronunciation sources.
- Each language has its own vocabulary identity. Never deduplicate across languages: the same spelling in two languages is two words.
- Keep each language's data files and sources separate, with their own licenses and credits.
- Offer only question types that make sense for the language.
- Keep the FSRS engine language-agnostic; tracks are what vary per language.
- Extend shared abstractions only when a real language needs them.

**Interface language vs. learning language:** the *interface language* is the UI locale (all text in `src/i18n`). The *learning language* is what is studied (vocabulary, grammar, pronunciation, exercises). They are chosen independently: a German interface is not a German learning language. Meanings are the learner's own (`meaningLang()` tags them `lang="tr"` in the German workspace, and as unknown in Other).

- Never infer one from the other.
- Keep UI translations out of vocabulary data, grammar rules, pronunciation and learning logic.
- A new interface language must not require a new learning language, and a new learning language must not require translating the whole interface.
- Switching the interface language must never change vocabulary, FSRS schedules, review history or progress.
- Comparison, normalization and answer validation belong to the learning language, never to the UI locale.

## Design & UX

- **Berlin Modern identity:** a warm, calm palette with one red accent, Fira Sans, and restrained surfaces. Every color, size, space, radius and motion value comes from `src/styles/tokens.css`; `tests/tokens.test.ts` checks contrast.
- **Consistency first:** extend existing patterns and components. No redesigns, new visual styles or extra components unless asked. Remove noise rather than add decoration.
- **Themes:** light and dark are both first-class; check both. `public/theme-boot.js` sets `data-theme` before paint.
- **Responsive:** mobile-first. Layouts must hold from 320 px wide to desktop and at 200% text size; sizes that hold text are in `rem`.
- **Accessibility:** real buttons and links, visible focus, full keyboard use, correct labels and live regions for screen readers, adequate tap targets. Concealed answers must not leak through `aria-*` text, titles or styling.
- **Motion:** short and purposeful; honor `prefers-reduced-motion` and forced colors, as `app.css` does.

## Design Skills

These skills may be installed; use the relevant ones for UI and design work:

- `apple-design` — product-level polish, clarity, interaction quality, accessibility.
- `emil-design-eng` — implementation craft, visual consistency, layout, responsive behavior.
- `break-ui` — adversarial review with worst-case data: overflow, edge cases, accessibility problems.
- `mobile-native` — touch targets, small screens, mobile browser behavior.

Pick the ones that fit the change; a small non-UI change needs none. If a skill is not available, follow the principles above and continue without blocking.

## Development & Validation

Use Node.js 24 (`.nvmrc`, `engines`).

| Script | Use |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run typecheck` | TypeScript check |
| `npm test` | All unit tests (Vitest) |
| `npm run build` | Typecheck and production build |
| `npm run test:e2e` | All Playwright projects (large) |
| `npm run test:smoke` | Chromium `@smoke` tests |
| `npm run verify` | Everything above in sequence |
| `npm run audio:sync` | Commons metadata sync (`-- --language en` for English); only when explicitly asked |

- Run focused tests for targeted changes: `npx vitest run tests/<file>.test.ts`, `npx playwright test e2e/<file>.spec.ts --project=chromium`.
- Run `npm run typecheck` and `npm run build` when code changes.
- Use browser tests for interaction, layout or responsive changes. Do not run the full E2E suite for minor edits.
- Never weaken, skip or delete a test to make it pass; fix the cause or report it.
- Keep dependencies minimal and pinned; do not add one without a clear need and approval.
- Preserve offline behavior and do not change unrelated functionality.

## Data Safety

- Never silently delete or rewrite learner words, review history, cards or collections.
- Keep migrations append-only and backups compatible unless a change is explicitly authorized.
- Only Smart Review may change FSRS state (see **Study modes**); nothing else touches cards or scheduled logs.
- Do not reveal hidden answers through audio, visual styling or accessibility metadata. Speakers appear only when the learner's word is visible or the answer has been revealed, and only play recordings of that word's own learning language.
- Never store pronunciation audio in IndexedDB, caches or JSON backups.
- `npm run build`, `npm run dev` and CI must never contact Wikimedia Commons.
- Run expensive external syncs (`npm run audio:sync`) only on explicit request, and never alongside another run.

## Git & Change Management

- Never commit or push without explicit approval. Never force-push or rewrite history without explicit authorization.
- Keep changes scoped to the task.
- Do not commit dumps, large datasets, audio files, scratch output, lock or temp files, or local PDF samples (`tests/fixtures/local`).
- After implementing, summarize what changed and which checks ran, including any failures.
