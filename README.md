# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Vosli fox icon" width="160" />

**A vocabulary learning app.**

English · [Türkçe](README.tr.md)
</div>

## What Is Vosli?

Vosli is a vocabulary learning app. Add words with your own meanings or import them from a file, then study them with practice and spaced repetition. It runs in the browser, with no server, account or paid service.

Two separate choices, both in Settings:

- **Learning language:** German, English or Other. Each is its own workspace with its own words, collections and progress. Other takes words of any language, without dictionary checks, pronunciation or a starter set.
- **Interface language:** English (default), Turkish or German. It changes only the app's text, never your words or progress.

## What Can It Do?

- Adds, edits, searches and favorites words, and organizes them into collections.
- Imports pasted text, CSV and text-based PDF files, with a preview first.
- Offers Free Practice by typing, listening, cards, or a multiple-choice test built from your own words. It never changes the review schedule.
- Schedules reviews in Smart Review with FSRS-6. New words are shown before they are asked, and a small slip can be put right once.
- Sets a daily goal for new words (5, 10 or 20). It is never a limit. A monthly calendar in the review plan shows how much of each day’s goal was met.
- Checks spelling against an offline dictionary for German and English. The checks only advise. For German, also checks articles and practices them (der, die, das); for English, accepts American and British spellings as the same answer.
- Plays real human pronunciation recordings: German, and American or British English.
- Backs up every workspace to one JSON file (older German-only backups still restore) and works offline as an installable PWA.

## How Does It Work?

1. You enter words or import them from a file.
2. Imported rows are reviewed before saving; for German, the dictionary only warns and suggests.
3. Words are studied in Free Practice or Smart Review.
4. Smart Review schedules word-to-meaning and meaning-to-word separately for each word, and adds a German article as a skill of its own once it is answered wrong.
5. Data stays on the device, in IndexedDB.

## Technologies

- **Frontend:** Preact, TypeScript, Vite
- **Data:** IndexedDB, Dexie
- **Scheduling:** ts-fsrs (FSRS-6)
- **PDF reading:** PDF.js
- **Offline:** vite-plugin-pwa
- **Tests:** Vitest, Playwright, axe

## Setup

Requirements:

- Node.js 24 (`.nvmrc`)

Install dependencies and start the app:

```bash
npm ci
npm run dev
```

Basic checks:

```bash
npm run typecheck && npm test && npm run build
```

For browser tests, run `npx playwright install` once, then `npm run test:e2e`. The production build is written to `dist` and runs on any static host.

## Project Structure

```text
vosli/
├── src/
│   ├── core/            # storage-independent logic and FSRS
│   ├── data/            # database, transactions and backups
│   ├── audio/           # pronunciation recordings and playback
│   ├── ui/              # screens and components
│   └── styles/          # design tokens and styles
├── public/
│   ├── dictionary/      # offline dictionaries, per language (de/, en/)
│   └── pronunciation/   # pronunciation lists and credits, per language (de/, en/)
├── scripts/             # dictionary and pronunciation data tools
├── tests/               # unit tests
└── e2e/                 # browser tests
```

## Data Sources

- **German dictionary and pronunciation list:** built from the German Wiktionary dump of 1 November 2026, via [Kaikki.org](https://kaikki.org/dewiktionary/rawdata.html).
- **English dictionary:** built from the [English Speller Database](https://github.com/en-wl/wordlist) (ESDB, formerly SCOWL), version of 3 December 2026.
- **A1, A2 and B1 Essentials:** Vosli's own selection and meanings, for German and English. The levels are a guide, not an official CEFR list. References:
  - Levels: *The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from https://www.cefr-j.org/download.html on 24/12/2026.*
  - German beginner words: [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) (CC BY 4.0), Kawaguchi 2007; Bond, Nomoto, Morgado da Costa & Bond 2020.
  - Gaps and word frequency: [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) by orgtre (CC BY 3.0); none of its data is included.
- **English pronunciation list:** built from the English entries of English Wiktionary (30 October 2026) and German Wiktionary (1 November 2026), via [Kaikki.org](https://kaikki.org/dictionary/English/), with Wikimedia Commons' own categories, [Lingua Libre](https://lingualibre.org/) recordings included, for words neither covers.
- **Recordings:** [Wikimedia Commons](https://commons.wikimedia.org/) files. Each was checked there for its license and author. English recordings are used only if they are American or British English, and words said two ways, such as *lead*, get no new recording.
- **Privacy:** recordings are not bundled or stored. Each one loads from Commons when you tap its speaker, so pronunciation needs an internet connection and Wikimedia can see which word is played.

Update steps are at the top of [scripts/build-dictionary.mjs](scripts/build-dictionary.mjs), [scripts/build-english-dictionary.mjs](scripts/build-english-dictionary.mjs), [scripts/sync-commons-audio.mjs](scripts/sync-commons-audio.mjs) (`--language en --wiktionary <file>` for English) and [scripts/build-english-audio.mjs](scripts/build-english-audio.mjs).

## License

Vosli's own code is under the [MIT License](LICENSE). The font and libraries it ships with keep their own licenses; every build lists them in `third-party-licenses.txt`, and the app shows them under **Settings → Sources & Licenses**.

The German dictionary and pronunciation list data are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); see [public/dictionary/de/LICENSE.txt](public/dictionary/de/LICENSE.txt), [public/pronunciation/de/LICENSE.txt](public/pronunciation/de/LICENSE.txt) and [public/pronunciation/en/LICENSE.txt](public/pronunciation/en/LICENSE.txt). The English dictionary data carries the notices in [public/dictionary/en/LICENSE.txt](public/dictionary/en/LICENSE.txt), which must stay with every copy. Pronunciation recordings carry their own licenses, shown on each word's page.

<div align="center">
  <p>Built by <a href="https://heykaan.dev">heykaan.dev</a>.</p>
</div>
