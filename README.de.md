# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Fuchs-Symbol von Vosli" width="160" />

**Deine Wörter. Dein Weg.**<br />
Eine persönliche Vokabel-App.

[vosli.app](https://vosli.app/de/)

[English](README.md) · [Türkçe](README.tr.md) · Deutsch
</div>

## Was ist Vosli?

Vosli ist eine persönliche Vokabel-App für jede Sprache. Füge die Wörter, die du lernen möchtest, mit deinen eigenen Bedeutungen hinzu, ordne sie und übe sie auf deine Weise.

Vosli läuft im Browser und braucht kein Konto. Melde dich nur an, wenn du dieselben Wörter auf mehreren Geräten haben möchtest. Für Deutsch und Englisch gibt es zusätzlich eigene Werkzeuge.

## Was kann Vosli?

Das funktioniert in jeder Sprache:

- **Sammeln:** Gib Wörter von Hand ein oder importiere eingefügten Text, CSV oder eine PDF-Datei mit Text und prüfe die Zeilen vor dem Speichern. Ordne sie in Favoriten und Sammlungen.
- **Freies Üben:** Übe durch Tippen, mit Karteikarten oder mit einem Multiple-Choice-Test aus deinen eigenen Wörtern. Dein Wiederholungsplan bleibt dabei immer unverändert.
- **Intelligente Wiederholung:** Fragt Wörter zum richtigen Zeitpunkt wieder ab und zeigt neue, bevor sie abgefragt werden. Das Tagesziel ist ein Ziel, keine Grenze.
- **Sicherung:** Speichere alles in einer Datei und stelle es auf einem anderen Gerät wieder her.
- **Mehrere Geräte:** Melde dich, wenn du möchtest, mit Google an, und deine Wörter und dein Lernstand kommen mit. Ohne Konto verlassen deine Wörter dein Gerät nicht.
- **Offline:** Installiere Vosli als App und nutze alles außer der Aussprache ohne Verbindung.

Das hängt von der Sprache ab:

| Eigene Werkzeuge | Deutsch | Englisch | Andere |
| --- | --- | --- | --- |
| Hinweise bei der Eingabe | Artikel, Rechtschreibung, Großschreibung, gebeugte Formen | Mögliche Tippfehler, kleingeschriebene Eigennamen | – |
| Aufnahmen und Hörübungen | Ja | Ja | – |
| Essentials für A1, A2 und B1 | Ja | Ja | – |
| Artikel üben (der, die, das) | Ja | – | – |

*Andere* ist ein gemeinsamer Bereich für alle übrigen Sprachen. Die Sprache der App selbst wählst du getrennt davon: Englisch, Türkisch oder Deutsch.

## Wie funktioniert es?

1. Wähle eine Lernsprache. Jede hat eigene Wörter, Sammlungen und einen eigenen Lernstand. In den Einstellungen kannst du wechseln.
2. Füge Wörter hinzu oder importiere sie. Hinweise sind nur Vorschläge; Vosli ändert nie von sich aus ein Wort.
3. Lerne mit „Freies Üben“ oder „Intelligente Wiederholung“. Die Intelligente Wiederholung plant die Richtungen Wort → Bedeutung und Bedeutung → Wort getrennt.
4. Lade ab und zu eine Sicherung herunter. Ohne Konto werden Wörter nur in diesem Browser und für diese Webadresse gespeichert: Wer den Browserspeicher leert, löscht sie, und nur eine Sicherung bringt sie an einen anderen Ort. Mit Konto liegen sie auch online, und deine Geräte teilen sie.

Was gespeichert wird und was dein Gerät verlässt, steht in der [Datenschutzerklärung](PRIVACY.md) (Englisch; auf Deutsch [auf der Website](https://vosli.app/de/privacy/)).

## Technologien

- **App:** Preact, TypeScript, Vite, vite-plugin-pwa
- **Website:** Astro, nur statische Seiten
- **Daten:** IndexedDB mit Dexie
- **Konten:** Supabase mit PostgreSQL, Anmeldung mit Google
- **Wiederholungsplanung:** FSRS-6 mit ts-fsrs
- **PDF-Import:** PDF.js
- **Tests:** Vitest, Playwright, axe

## Einrichtung

Benötigt Node.js 24.

```bash
npm ci
npm ci --prefix site
npm run dev        # die App
npm run dev:site   # die Website
```

- **Prüfen:** `npm run typecheck`, `npm test` und `npm run build`. Für Browsertests einmal `npx playwright install` ausführen, danach `npm run test:e2e`. `npm run test:backend` prüft Konten und Synchronisierung mit einer lokalen Datenbank und braucht `brew install postgresql@17 postgrest`.
- **Build:** `npm run build` legt die Website in das Stammverzeichnis von `dist` und die App unter `/app/`. `npm run preview` zeigt beide zusammen.
- **Mitwirken:** Die Entwicklungsregeln stehen in [AGENTS.md](AGENTS.md) (Englisch).

## Projektstruktur

```text
vosli/
├── src/
│   ├── core/            # Logik ohne Speicher und Oberfläche, einschließlich Planung
│   │   └── languages/   # eigene Regeln für Deutsch, Englisch und Andere
│   ├── data/            # Datenbank, Sicherungen, Startersets und Synchronisierung
│   ├── account/         # Anmeldung und Zeitpunkt der Synchronisierung
│   ├── dictionary/      # Laden der Wortprüfungen
│   ├── pdf/             # Lesen von Wortlisten aus PDF-Dateien
│   ├── audio/           # Wiedergabe der Aussprache
│   ├── i18n/            # Texte der Oberfläche
│   ├── ui/              # Ansichten und Komponenten
│   └── styles/          # Design-Tokens und Stile
├── site/                # Website mit eigenen Paketen
├── supabase/            # Datenbank und Funktionen in der Cloud
├── docs/                # wie Konten und Synchronisierung funktionieren
├── public/              # Symbole, Wörterbücher und Aussprachelisten
├── design/              # Quellen der Vorschaubilder
├── scripts/             # Werkzeuge für Sprachdaten, Builds und Pflege
├── tests/               # Unit- und Backend-Tests
└── e2e/                 # Browsertests
```

## Datenquellen

**Wörterbücher**

- [Deutschsprachiges Wiktionary](https://de.wiktionary.org/) · CC BY-SA 4.0 · Prüft deutsche Wörter und Artikel.
- [English Speller Database (ESDB)](https://github.com/en-wl/wordlist) · Prüft die englische Schreibweise.

**Essentials**

- [CEFR-J Wordlist Version 1.6](https://www.cefr-j.org/download.html) · Yukio Tono, Tokyo University of Foreign Studies · Orientierung für die Wortniveaus. Wortauswahl und Bedeutungen stammen von Vosli und sind keine offizielle GER-Liste.
- [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) · CC BY 4.0 · Referenz für deutsche Grundwörter.
- [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) · CC BY 3.0 · Dient dazu, die Häufigkeit der Wörter zu prüfen und Lücken zu finden.

**Aussprache**

- [Wikimedia Commons](https://commons.wikimedia.org/) · Menschliche Stimmen, die erst beim Abspielen geladen werden.
- [Deutschsprachiges Wiktionary](https://de.wiktionary.org/), [Englischsprachiges Wiktionary](https://en.wiktionary.org/) · CC BY-SA 4.0 · Zeigen, welche Aufnahme zu einem Wort gehört.

Die Wiktionary-Daten kommen über [Kaikki.org](https://kaikki.org/). Alle Quellen- und Literaturangaben stehen in der App unter **Einstellungen → Quellen und Lizenzen**.

## Lizenz

- **Eigener Code von Vosli** · Copyright (c) 2026-2027 Kaan Demir · [AGPL-3.0-only](LICENSE)
- **Name, Logo und Fuchs** · Nicht Teil der Softwarelizenz, alle Rechte vorbehalten. Dazu gehören auch der Slogan, die App-Symbole, die Vorschaubilder zum Teilen und die Zeichnungen des Fuchses in den Quelldateien. Du darfst sie mit einer unveränderten Kopie von Vosli weitergeben und den Namen nennen, um die Herkunft eines Werks anzugeben. Eine veränderte Version braucht einen eigenen Namen, ein eigenes Logo und eigene Zeichnungen und darf nicht den Eindruck erwecken, sie sei Vosli oder werde von Vosli unterstützt.
- **Deutsches Wörterbuch und Aussprachelisten** · CC BY-SA 4.0 · [deutsches Wörterbuch](public/dictionary/de/LICENSE.txt), [deutsche Aussprache](public/pronunciation/de/LICENSE.txt), [englische Aussprache](public/pronunciation/en/LICENSE.txt)
- **Englisches Wörterbuch** · [ESDB](public/dictionary/en/LICENSE.txt)
- **Aufnahmen** · Jede hat eigene Urheber und eine eigene Lizenz, angegeben auf der Seite des Wortes.
- **Google-Logo** · Gehört Google und wird nur in der Anmeldeschaltfläche verwendet.
- **Bibliotheken und Schrift** · Behalten ihre eigenen Lizenzen, aufgeführt in der Datei `third-party-licenses.txt` jedes Builds.

Die Lizenztexte der Sprachdaten müssen jeder Kopie beiliegen.

<div align="center">
  <p>Entwickelt von <a href="https://heykaan.dev">heykaan.dev</a>.</p>
</div>
