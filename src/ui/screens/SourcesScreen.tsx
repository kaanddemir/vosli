import { Fragment, type ComponentChildren } from 'preact';
import { useId, useState } from 'preact/hooks';
import { t } from '../../i18n/strings';
import { List } from '../components/List';
import { Screen } from '../components/Screen';
import { hrefFor } from '../router';

const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
const CC_BY_3 = 'https://creativecommons.org/licenses/by/3.0/';
const CC_BY_SA = 'https://creativecommons.org/licenses/by-sa/4.0/';
/** The license asks that whoever uses the app can get its source. */
const SOURCE_CODE = 'https://github.com/kaanddemir/vosli';
const THIRD_PARTY = './third-party-licenses.txt';

/** Opens beside the app, so an installed app with no back button of its own is never left behind. */
const Out = ({ href, children }: { href: string; children: ComponentChildren }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

interface SourceProps {
  /** What the source calls itself. */
  name: string;
  href?: string;
  /** A standard license by its official name, linked to its terms where those are not among the notices. One with terms of its own has none: its notice or citation says them, never a summary. */
  license?: string;
  licenseHref?: string;
  /** Who made it. */
  by?: string;
  /** What Vosli uses it for, where the section does not already say so. */
  use?: string;
  testId?: string;
  /** License notices in the build, so they open offline. */
  notices?: readonly { label: string; file: string }[];
  /** The complete citation in the wording its authors ask for, never shortened or translated. */
  citation?: readonly string[];
}

/** Every source, in the same order: its name, its license and author, its use, then a line of links to its legal texts. What it lacks is left out. */
function Source({ name, href, license, licenseHref, by, use, testId, notices, citation }: SourceProps) {
  const [cited, setCited] = useState(false);
  const citationId = useId();
  const details: ComponentChildren[] = [
    licenseHref ? <Out href={licenseHref}>{license}</Out> : license,
    by,
  ].filter(Boolean);
  return (
    <li class="list-item">
      <div class="source">
        <h3 class="source-name">{href ? <Out href={href}>{name}</Out> : name}</h3>
        <p class="source-meta">
          {details.map((detail, at) => <Fragment key={at}>{at > 0 && ' · '}{detail}</Fragment>)}
        </p>
        {use && <p class="source-use" data-testid={testId}>{use}</p>}
        {(notices || citation) && (
          <p class="source-legal">
            {notices?.map(({ label, file }) => <Out key={file} href={file}>{label}</Out>)}
            {citation && <button type="button" aria-expanded={cited} aria-controls={citationId} onClick={() => setCited(!cited)}>{t.sources.citation}</button>}
          </p>
        )}
        {citation && (
          <div id={citationId} class="source-citation" lang="en" hidden={!cited}>
            {citation.map((text) => <p key={text}>{text}</p>)}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * What Vosli is built from, for every learning language and in every workspace: the credits belong to the app, not to
 * what is being studied. Vosli's own license comes first and apart, so it is never read as covering the rest. The page
 * and the license notices are part of the app, so they open offline. Names, licenses and citations are written as
 * their owners write them, in every interface language.
 */
export function SourcesScreen() {
  const s = t.sources;
  return (
    <Screen title={t.settings.sources} back={{ href: hrefFor('settings'), label: t.settings.title }}>
      <List label={s.code}>
        <Source name={t.appName} href={SOURCE_CODE} license="GNU AGPL 3.0" by="Copyright (c) 2026-2027 Kaan Demir" notices={[{ label: s.notice, file: './LICENSE.txt' }]} />
      </List>
      <List label={s.dictionaries}>
        <Source name={s.wiktionary} href="https://de.wiktionary.org/" license="CC BY-SA 4.0" licenseHref={CC_BY_SA} by={s.wiktionaryBy} use={s.wiktionaryUse} notices={[{ label: s.notice, file: './dictionary/de/LICENSE.txt' }]} />
        <Source name="English Speller Database (ESDB)" href="https://github.com/en-wl/wordlist" by="Copyright 2000-2026 by Kevin Atkinson" use={s.esdbUse} notices={[{ label: s.notice, file: './dictionary/en/LICENSE.txt' }]} />
      </List>
      {/* The A1, A2 and B1 sets are Vosli's own selection. These are what it was checked against. */}
      <List label={s.essentials}>
        <Source
          name="CEFR-J Wordlist Version 1.6"
          href="https://www.cefr-j.org/download.html"
          by="Yukio Tono, Tokyo University of Foreign Studies"
          use={s.levelsUse}
          citation={['The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from https://www.cefr-j.org/download.html on 24/12/2026.']}
        />
        <Source
          name="TUFS Basic Vocabulary"
          href="https://malindo.aa-ken.jp/TUFSOpenLgResources.html"
          license="CC BY 4.0"
          licenseHref={CC_BY}
          by="Tokyo University of Foreign Studies"
          use={s.beginnerUse}
          citation={[
            'Kawaguchi, Yuji. 2007. Foundations of Center of Usage-Based Linguistic Informatics (UBLI). In Yuji Kawaguchi, Toshihiro Takagaki, Nobuo Tomimori and Yoichiro Tsuruga (eds.) Corpus-Based Perspectives in Linguistics, 3-28. Amsterdam: John Benjamins.',
            'Francis Bond, Hiroki Nomoto, Luís Morgado da Costa, and Arthur Bond. 2020. Linking the TUFS Basic Vocabulary to the Open Multilingual Wordnet. In Proceedings of the Twelfth Language Resources and Evaluation Conference, pages 3181–3188, Marseille, France. European Language Resources Association.',
          ]}
        />
        <Source name="google-books-ngram-frequency" href="https://github.com/orgtre/google-books-ngram-frequency" license="CC BY 3.0" licenseHref={CC_BY_3} by="orgtre, Google Books Ngram Corpus" use={s.frequencyUse} />
      </List>
      <List label={s.pronunciation}>
        <Source name="Wikimedia Commons" href="https://commons.wikimedia.org/" license="CC BY-SA, CC BY, CC0, GFDL, FAL" use={s.recordingsUse} testId="pronunciation-privacy" />
        <Source
          name={s.wiktionary}
          href="https://de.wiktionary.org/"
          license="CC BY-SA 4.0"
          licenseHref={CC_BY_SA}
          by={s.wiktionaryBy}
          use={s.recordingListUse}
          notices={[{ label: s.noticeFor(t.lang.de.name), file: './pronunciation/de/LICENSE.txt' }, { label: s.noticeFor(t.lang.en.name), file: './pronunciation/en/LICENSE.txt' }]}
        />
        <Source name={s.wiktionaryEnglish} href="https://en.wiktionary.org/" license="CC BY-SA 4.0" licenseHref={CC_BY_SA} by={s.wiktionaryBy} use={s.englishRecordingListUse} notices={[{ label: s.notice, file: './pronunciation/en/LICENSE.txt' }]} />
      </List>
      <List label={s.font}>
        <Source name="Fira Sans" href="https://github.com/mozilla/Fira" license="SIL Open Font License 1.1" by="The Mozilla Foundation and Telefonica S.A." notices={[{ label: s.notice, file: THIRD_PARTY }]} />
      </List>
      <List label={s.libraries}>
        <Source name={s.libraryNames} license="MIT, Apache 2.0, BSD" notices={[{ label: s.notices, file: THIRD_PARTY }]} />
      </List>
    </Screen>
  );
}
