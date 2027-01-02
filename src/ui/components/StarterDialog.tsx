import { useState } from 'preact/hooks';
import type { StarterLanguage } from '../../core/languages/capabilities';
import { addStarterCollection, STARTER_MEANING_LANGUAGES, starterSize, type StarterLevel, type StarterMeaningLanguage, type StarterResult } from '../../data/starter';
import { currentLocale, DOCUMENT_LANG, LOCALE_NAMES, type Locale } from '../../i18n/locale';
import { t } from '../../i18n/strings';
import { requestPersistence } from '../../data/persistence';
import { useDb } from '../dbContext';
import { failureText } from '../failureText';
import { Modal } from './Modal';

/**
 * The meaning language the dialog opens with: the interface language where the set has it, otherwise none. Which other
 * language the learner reads is not ours to guess, so then they choose before adding.
 */
export function starterMeaningsFor(language: StarterLanguage, locale: Locale): StarterMeaningLanguage | null {
  return STARTER_MEANING_LANGUAGES[language].includes(locale) ? locale : null;
}

/**
 * Offers one set, A1 Essentials unless told otherwise: what it is, the language of its meanings, and one button to add it. The learner always
 * chooses that language, whatever the interface speaks; the meanings are ordinary ones after that, theirs to change.
 * The welcome passes its own confirm, which adds the set together with the first-start choice; anywhere else the
 * set is added here.
 */
export function StarterDialog({ language, level = 'a1', onAdded, onConfirm, onClose }: { language: StarterLanguage; level?: StarterLevel; onAdded?: (result: StarterResult) => void; onConfirm?: (meanings: StarterMeaningLanguage) => Promise<void>; onClose: () => void }) {
  const db = useDb();
  const [meanings, setMeanings] = useState(() => starterMeaningsFor(language, currentLocale()));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);

  const add = async () => {
    if (!meanings) return;
    setBusy(true);
    setFailed(null);
    try {
      if (onConfirm) await onConfirm(meanings);
      else {
        const result = await addStarterCollection(db, language, t.starter.names[level], meanings, Date.now(), level);
        void requestPersistence();
        onAdded?.(result);
      }
    } catch (error) {
      console.error(error);
      setFailed(error);
      setBusy(false);
    }
  };

  return (
    <Modal titleId="starter-title" onClose={onClose} busy={busy}>
      <h2 id="starter-title">{t.starter.names[level]}</h2>
      <p>{t.lang[language].starterSupport(starterSize(language, level), level.toUpperCase())}</p>
      <p class="muted">{t.starter.note}</p>
      <div class="welcome-group">
        <span class="welcome-label" id="starter-meanings">{t.starter.meanings}</span>
        <fieldset class="segmented segmented-full" aria-labelledby="starter-meanings" disabled={busy}>
          {STARTER_MEANING_LANGUAGES[language].map((option) => (
            <label key={option}>
              <input type="radio" name="starter-meanings" value={option} checked={meanings === option} onChange={() => setMeanings(option)} />
              {/* Each name in its own language, as everywhere an interface language is chosen. */}
              <span lang={DOCUMENT_LANG[option]}>{LOCALE_NAMES[option]}</span>
            </label>
          ))}
        </fieldset>
      </div>
      {failed !== null && <p class="status-error" role="alert">{failureText(t.starter.failed(t.starter.names[level]), failed)}</p>}
      <div class="btn-row">
        <button type="button" class="btn" disabled={busy} onClick={onClose}>{t.common.cancel}</button>
        <button type="button" class="btn btn-primary" disabled={busy || !meanings} onClick={() => void add()} data-testid="starter-add">{t.starter.add}</button>
      </div>
    </Modal>
  );
}
