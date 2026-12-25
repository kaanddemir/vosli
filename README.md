# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Vosli fox icon" width="160" />

**Your words. Your way.**<br />
A personal vocabulary app.

English · [Türkçe](README.tr.md)
</div>

## What Is Vosli?

Vosli is a personal vocabulary app. Add the words you want to learn, organize them and practice them your way.

It takes words from any language, each with your own meanings. German and English currently have dedicated tools as well. Vosli runs in the browser and needs no account.

## What Can It Do?

- **Collect:** add words by hand, or import pasted text, CSV or a text-based PDF and check the rows before saving. Sort them into favorites and collections.
- **Free Practice:** type, flip cards, listen, or take a multiple-choice test made from your own words. It never changes your review schedule.
- **Smart Review:** brings words back at the right time and shows new ones before asking them. The daily goal is a target, not a limit.
- **Backup:** save everything to one file and restore it on another device.
- **Offline:** install it as an app and use everything except pronunciation without a connection.

| Dedicated tools | German | English | Other |
| --- | --- | --- | --- |
| Entry warnings | Articles, spelling, capitals, inflected forms | Likely typos, names in lowercase | – |
| Recordings and listening practice | Yes | American or British | – |
| A1, A2 and B1 Essentials | Yes | Yes | – |
| Article practice (der, die, das) | Yes | – | – |

Collections and both study modes work in all three. *Other* is one shared space for every remaining language. The app's own text is a separate choice: English, Turkish or German.

## How Does It Work?

1. Choose a learning language. Each has its own words, collections and progress, and you can switch in Settings.
2. Add or import words. Warnings only advise; Vosli never changes a word by itself.
3. Study in Free Practice or Smart Review. Smart Review schedules word to meaning and meaning to word separately. In German, a word's article gets its own questions after a mistake with it.
4. Download a backup now and then. Words are saved in this browser, and clearing its storage deletes them.

## Technologies

- **App:** Preact, TypeScript, Vite, vite-plugin-pwa
- **Data:** IndexedDB with Dexie
- **Scheduling:** FSRS-6 with ts-fsrs
- **PDF reading:** PDF.js
- **Tests:** Vitest, Playwright, axe

## Setup

Requires Node.js 24.

```bash
npm ci
npm run dev
```

Check changes with `npm run typecheck`, `npm test` and `npm run build`. For browser tests, run `npx playwright install` once, then `npm run test:e2e`. The build in `dist` runs on any static host. Contributor rules are in [AGENTS.md](AGENTS.md).

## Project Structure

```text
vosli/
├── src/
│   ├── core/            # logic without storage or interface, including scheduling
│   ├── data/            # database, backups and starter sets
│   ├── audio/           # pronunciation playback
│   ├── i18n/            # interface text
│   ├── ui/              # screens and components
│   └── styles/          # design tokens and styles
├── public/              # icons, dictionaries and pronunciation lists
├── scripts/             # tools that build the language data
├── tests/               # unit tests
└── e2e/                 # browser tests
```

## Data Sources

- **German dictionary and pronunciation list:** German Wiktionary, dump of 1 November 2026, via [Kaikki.org](https://kaikki.org/dewiktionary/rawdata.html).
- **English dictionary:** [English Speller Database](https://github.com/en-wl/wordlist) (ESDB, formerly SCOWL), version of 3 December 2026.
- **English pronunciation list:** English Wiktionary (30 October 2026, via [Kaikki.org](https://kaikki.org/dictionary/English/)), German Wiktionary (1 November 2026), and Wikimedia Commons' own categories, including [Lingua Libre](https://lingualibre.org/) recordings.
- **Recordings:** people's voices from [Wikimedia Commons](https://commons.wikimedia.org/), for about 86,500 German and 55,200 English dictionary entries. They are not bundled or stored: each loads from Commons when played, so Wikimedia can see the request.
- **Essentials:** Vosli's own selection and meanings. The levels are a guide, not an official CEFR list. References:
  - Levels: *The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from https://www.cefr-j.org/download.html on 24/12/2026.*
  - German beginner words: [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) (CC BY 4.0), Kawaguchi 2007; Bond, Nomoto, Morgado da Costa & Bond 2020.
  - Gaps and word frequency: [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) by orgtre (CC BY 3.0); none of its data is included.

To update the data, follow the steps at the top of each build script in [scripts/](scripts/).

## License

Vosli's own code is under the [MIT License](LICENSE). Bundled libraries and the font keep their own licenses, listed in each build's `third-party-licenses.txt` and in the app under **Settings → Sources & Licenses**.

The language data has separate terms, which must stay with every copy:

- **German dictionary and both pronunciation lists:** [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Notices: [German dictionary](public/dictionary/de/LICENSE.txt), [German pronunciation](public/pronunciation/de/LICENSE.txt), [English pronunciation](public/pronunciation/en/LICENSE.txt).
- **English dictionary:** the [ESDB notices](public/dictionary/en/LICENSE.txt).
- **Recordings:** each has its own author and license, shown on the word's page.

<div align="center">
  <p>Built by <a href="https://heykaan.dev">heykaan.dev</a>.</p>
</div>
