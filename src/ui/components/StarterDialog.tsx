import { useState } from 'preact/hooks';
import { addStarterCollection, STARTER_SIZE, type StarterResult } from '../../data/starter';
import type { StarterMeaningLanguage } from '../../data/starterA1';
import { currentLocale, type Locale } from '../../i18n/locale';
import { t } from '../../i18n/strings';
import { useDb } from '../dbContext';
import { Modal } from './Modal';

/**
 * The meanings the starter set comes with, so nothing more has to be asked: Turkish ones in a Turkish interface,
 * English ones otherwise. They are ordinary meanings after that, and the learner may change any of them.
 */
export const starterMeaningsFor = (locale: Locale): StarterMeaningLanguage => (locale === 'tr' ? 'tr' : 'en');

/**
 * Offers A1 Essentials: what it is, and one button to add it. The welcome passes its own confirm, which adds the set
 * together with the first-start choice; anywhere else the set is added here.
 */
export function StarterDialog({ onAdded, onConfirm, onClose }: { onAdded?: (result: StarterResult) => void; onConfirm?: () => Promise<void>; onClose: () => void }) {
  const db = useDb();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const add = async () => {
    setBusy(true);
    setFailed(false);
    try {
      if (onConfirm) await onConfirm();
      else onAdded?.(await addStarterCollection(db, t.starter.name, starterMeaningsFor(currentLocale()), Date.now()));
    } catch (error) {
      console.error(error);
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <Modal titleId="starter-title" onClose={onClose} busy={busy}>
      <h2 id="starter-title">{t.starter.name}</h2>
      <p>{t.starter.support(STARTER_SIZE)}</p>
      <p class="muted">{t.starter.note}</p>
      {failed && <p class="status-error" role="alert">{t.starter.failed}</p>}
      <div class="btn-row">
        <button type="button" class="btn" disabled={busy} onClick={onClose}>{t.common.cancel}</button>
        <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void add()} data-testid="starter-add">{t.starter.add}</button>
      </div>
    </Modal>
  );
}
