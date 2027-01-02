# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Vosli fox icon" width="160" />

**Your words. Your way.**<br />
A personal vocabulary app.

[vosli.app](https://vosli.app)

English · [Türkçe](README.tr.md) · [Deutsch](README.de.md)
</div>

## What Is Vosli?

Vosli is a personal vocabulary app for any language. Add the words you want to learn with your own meanings, organize them and practice them your way.

It runs in the browser and needs no account. Sign in only if you want the same words on several devices. German and English have dedicated tools as well.

## What Can It Do?

These work in every language:

- **Collect:** add words by hand, or import pasted text, CSV or a text-based PDF and check the rows before saving. Sort them into favorites and collections.
- **Free Practice:** type, flip cards or take a multiple-choice test made from your own words. It never changes your review schedule.
- **Smart Review:** brings words back at the right time and shows new ones before asking them. The daily goal is a target, not a limit.
- **Backup:** save everything to one file and restore it on another device.
- **Several devices:** sign in with Google, if you like, and your words and progress follow you. Without an account, your words never leave your device.
- **Offline:** install it as an app and use everything except pronunciation without a connection.

These depend on the language:

| Dedicated tools | German | English | Other |
| --- | --- | --- | --- |
| Entry warnings | Articles, spelling, capitals, inflected forms | Likely typos, names in lowercase | – |
| Recordings and listening practice | Yes | Yes | – |
| A1, A2 and B1 Essentials | Yes | Yes | – |
| Article practice (der, die, das) | Yes | – | – |

*Other* is one shared space for every remaining language. The app's own text is a separate choice: English, Turkish or German.

## How Does It Work?

1. Choose a learning language. Each has its own words, collections and progress, and you can switch in Settings.
2. Add or import words. Warnings only advise; Vosli never changes a word by itself.
3. Study in Free Practice or Smart Review. Smart Review schedules word to meaning and meaning to word separately.
4. Download a backup now and then. Without an account, words are saved only in this browser, for this web address: clearing its storage deletes them, and only a backup moves them elsewhere. With one, they are also stored online and shared by your devices.

What is stored and what leaves your device is described in [Privacy](PRIVACY.md).

## Technologies

- **App:** Preact, TypeScript, Vite, vite-plugin-pwa
- **Website:** Astro, static pages only
- **Data:** IndexedDB with Dexie
- **Accounts:** Supabase with PostgreSQL, sign-in with Google
- **Scheduling:** FSRS-6 with ts-fsrs
- **PDF reading:** PDF.js
- **Tests:** Vitest, Playwright, axe

## Setup

Requires Node.js 24.

```bash
npm ci
npm ci --prefix site
npm run dev        # the app
npm run dev:site   # the website
```

- **Check:** `npm run typecheck`, `npm test` and `npm run build`. For browser tests, run `npx playwright install` once, then `npm run test:e2e`. `npm run test:backend` tests accounts and synchronization on a local database and needs `brew install postgresql@17 postgrest`.
- **Build:** `npm run build` puts the website at the root of `dist` and the app in `/app/`. `npm run preview` shows them together.
- **Contributing:** the development rules are in [AGENTS.md](AGENTS.md).

## Project Structure

```text
vosli/
├── src/
│   ├── core/            # logic without storage or interface, including scheduling
│   │   └── languages/   # what German, English and Other each do their own way
│   ├── data/            # database, backups, starter sets and synchronization
│   ├── account/         # signing in and when to synchronize
│   ├── dictionary/      # loading the word checks
│   ├── pdf/             # reading PDF word lists
│   ├── audio/           # pronunciation playback
│   ├── i18n/            # interface text
│   ├── ui/              # screens and components
│   └── styles/          # design tokens and styles
├── site/                # website, with its own packages
├── supabase/            # database and functions of the cloud
├── docs/                # how accounts and synchronization work
├── public/              # icons, dictionaries and pronunciation lists
├── design/              # sources of the sharing images
├── scripts/             # tools for language data, builds and upkeep
├── tests/               # unit and backend tests
└── e2e/                 # browser tests
```

## Data Sources

**Dictionaries**

- [German Wiktionary](https://de.wiktionary.org/) · CC BY-SA 4.0 · Checks German words and articles.
- [English Speller Database (ESDB)](https://github.com/en-wl/wordlist) · Checks English spelling.

**Essentials**

- [CEFR-J Wordlist Version 1.6](https://www.cefr-j.org/download.html) · Yukio Tono, Tokyo University of Foreign Studies · Guide to the word levels. The words and meanings are Vosli's own, not an official CEFR list.
- [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) · CC BY 4.0 · Reference for German beginner words.
- [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) · CC BY 3.0 · Used to check how common words are and find gaps.

**Pronunciation**

- [Wikimedia Commons](https://commons.wikimedia.org/) · People's recordings, loaded only when played.
- [German Wiktionary](https://de.wiktionary.org/), [English Wiktionary](https://en.wiktionary.org/) · CC BY-SA 4.0 · Show which recording belongs to a word.

Wiktionary data comes via [Kaikki.org](https://kaikki.org/). Full credits and citations are in the app under **Settings → Sources & Licenses**.

## License

- **Vosli's own code** · Copyright (c) 2026-2027 Kaan Demir · [AGPL-3.0-only](LICENSE)
- **Name, logo and fox** · Not covered by the software license, all rights reserved. This includes the slogan, the app icons, the sharing images and the drawings of the fox in the source files. You may pass them on in an unmodified copy of Vosli and use the name to say where a work comes from. A modified version needs its own name, logo and artwork and must not suggest that it is Vosli or endorsed by it.
- **German dictionary and pronunciation lists** · CC BY-SA 4.0 · [German dictionary](public/dictionary/de/LICENSE.txt), [German pronunciation](public/pronunciation/de/LICENSE.txt), [English pronunciation](public/pronunciation/en/LICENSE.txt)
- **English dictionary** · [ESDB](public/dictionary/en/LICENSE.txt)
- **Recordings** · Each has its own author and license, shown on the word's page.
- **Google logo** · Belongs to Google, used only in the sign-in button.
- **Libraries and font** · Keep their own licenses, listed in each build's `third-party-licenses.txt`.

The license texts of the language data must stay with every copy.

<div align="center">
  <p>Built by <a href="https://heykaan.dev">heykaan.dev</a>.</p>
</div>
