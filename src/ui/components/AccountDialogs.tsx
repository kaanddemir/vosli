import { useEffect, useState } from 'preact/hooks';
import { claim, clearNotices, confirmReturned, countBoth, DeletionError, join, recount, removeAccount, signOut } from '../../account/control';
import type { SignInProblem } from '../../account/service';
import { accountState, announceLibraryChange } from '../../account/state';
import type { LearningLanguage } from '../../core/languages/capabilities';
import { afterDataReplaced } from '../../data/reset';
import { readUnsent } from '../../data/sync/account';
import { bringBack, chooseCards, letGo, type CardChoice } from '../../data/sync/held';
import { placesOf, type WaitingPlace } from '../../data/sync/waiting';
import type { Held, HeldCard, HeldWord } from '../../data/sync/records';
import { t } from '../../i18n/strings';
import { useAccount } from '../account';
import { useDb } from '../dbContext';
import { failureText } from '../failureText';
import { hrefFor, hrefForCollection, hrefForWord } from '../router';
import { saveBackup } from '../saveBackup';
import { textIn, wordLang } from '../workspace';
import { GoogleButton, problemOf } from './GoogleButton';
import { Row } from './List';
import { ConfirmDialog, Modal } from './Modal';
import { Options } from './Options';
import { LoadingState } from './Screen';

/** Before words of this device and of an account meet for the first time: what will happen, and a choice if both have some. */
export function JoinDialog({ onClose }: { onClose: () => void }) {
  const db = useDb();
  const { email, other } = useAccount();
  const [counts, setCounts] = useState<{ device: number; account: number } | null>(null);
  const [how, setHow] = useState<'join' | 'replace'>('join');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = () => {
    setError(null);
    countBoth().then(({ device, account }) => (account === null ? setError(t.account.unreachable) : setCounts({ device, account })), (reason: unknown) => {
      console.error(reason);
      setError(t.common.loadFailed);
    });
  };
  useEffect(read, []);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      if (how === 'replace') await saveBackup(db, Date.now(), 'before-restore');
      await join(how);
      onClose();
    } catch (reason) {
      console.error(reason);
      setError(failureText(t.common.saveFailed, reason));
      setBusy(false);
    }
  };

  const isPlain = counts !== null && counts.account === 0 && !other;
  return (
    <Modal titleId="join-title" onClose={onClose} busy={busy}>
      {/* It holds the first focus: back from Google nothing was pressed yet, so no button should look chosen. */}
      <h2 id="join-title" tabIndex={-1} autofocus>{counts === null ? t.account.setUp : isPlain ? t.account.joinTitle : t.account.bothTitle}</h2>
      {counts === null && !error && <LoadingState />}
      {counts && other && <p class="dialog-warning">{t.account.otherAccount(email ?? '')}</p>}
      {counts && isPlain && <p>{t.account.joinBody(counts.device)}</p>}
      {counts && !isPlain && (
        <dl class="summary">
          <dt>{t.account.onDevice}</dt>
          <dd>{t.common.words(counts.device)}</dd>
          <dt>{t.account.inAccount}</dt>
          <dd>{t.common.words(counts.account)}</dd>
        </dl>
      )}
      {counts && !isPlain && (
        <Options
          name="join"
          label={t.account.bothLabel}
          value={how}
          disabled={busy}
          onChange={setHow}
          options={[
            { value: 'join', title: t.account.together, detail: t.account.togetherDetail },
            { value: 'replace', title: t.account.replace, detail: t.account.replaceDetail(counts.device) },
          ]}
        />
      )}
      {error && <p class="status-error" role="alert">{error}</p>}
      {counts && how === 'join' && <BackupLink />}
      <div class="btn-row">
        <button type="button" class="btn" disabled={busy} onClick={onClose}>{t.account.notNow}</button>
        {counts ? <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void confirm()}>{isPlain ? t.account.joinConfirm : t.welcome.continue}</button> : <button type="button" class="btn btn-primary" disabled={!error} onClick={read}>{t.practice.retryAudio}</button>}
      </div>
    </Modal>
  );
}

/** A copy of what is here, offered wherever something is about to change for good. */
function BackupLink() {
  const db = useDb();
  const [said, setSaid] = useState<string | null>(null);
  const save = () => saveBackup(db, Date.now(), 'manual').then((whole) => setSaid(whole ? t.settings.downloaded : t.settings.downloadDamaged), () => setSaid(t.settings.downloadFailed));
  return (
    <div class="status-line">
      <button type="button" class="link-btn link-start" onClick={() => void save()}>{t.settings.download}</button>
      <span class="form-hint" role="status">{said}</span>
    </div>
  );
}

const nameOf = (entry: Held): string | null => ('word' in entry ? entry.word.term : null);

export function SignOutDialog({ switching = false, onClose, onDone }: { /** Another account follows. */ switching?: boolean; onClose: () => void; onDone: () => void }) {
  const db = useDb();
  const { unsent, held } = useAccount();
  const [words, setWords] = useState<'keep' | 'remove'>('keep');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = held.map(nameOf).filter((name) => name !== null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      // A change made in another tab since this was shown is named first.
      const known = accountState();
      const now = await readUnsent(db);
      if (words === 'remove' && (now.changes > unsent || now.held.length > known.held.length)) {
        await recount();
        setBusy(false);
        return;
      }
      await signOut(words);
      if (words === 'remove') {
        // Every screen, saved session and other tab was built on the words just removed.
        afterDataReplaced();
        if (!switching) {
          history.replaceState(null, '', hrefFor('home'));
          location.reload();
          return;
        }
        announceLibraryChange();
      }
      onDone();
    } catch (reason) {
      console.error(reason);
      setError(t.account.signOutFailed);
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      title={switching ? t.account.switchTitle : t.account.signOutTitle}
      body={
        <>
          <Options
            name="sign-out"
            label={t.account.signOutLabel}
            value={words}
            disabled={busy}
            onChange={setWords}
            options={[
              { value: 'keep', title: t.account.keep, detail: switching ? t.account.keepSwitchingDetail : t.account.keepDetail },
              { value: 'remove', title: t.account.removeWords, detail: switching ? t.account.removeWordsSwitchingDetail : t.account.removeWordsDetail },
            ]}
          />
          {words === 'remove' && unsent > 0 && <p class="dialog-warning status-error" role="status">{t.account.unsentWarning(unsent)}</p>}
          {words === 'remove' && names.length > 0 && <p class="dialog-warning status-error" role="status">{t.account.heldWarning(names.join(', '))}</p>}
          {words === 'remove' && <BackupLink />}
        </>
      }
      confirmLabel={switching ? t.account.switchConfirm : t.account.signOut}
      error={error}
      busy={busy}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}

/**
 * Asks to sign in anew before it deletes: the page leaves for Google and opens this again. Only then comes the
 * button that deletes, and the service checks the moment of signing in once more by itself.
 */
export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { email } = useAccount();
  // Kept while the account goes, or the last drawing would have no address.
  const [address, setAddress] = useState(email ?? '');
  const [returned] = useState(() => claim('delete'));
  /** Signed in to just now, so nothing but the last word is missing. */
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(returned !== null);
  const [error, setError] = useState<string | null>(null);
  const say = (problem: SignInProblem | null) => setError(problem && t.account.problems[problem]);

  useEffect(() => {
    if (email) setAddress(email);
  }, [email]);
  useEffect(() => {
    if (!returned) return;
    confirmReturned(returned)
      .then(setConfirmed, (reason: unknown) => say(problemOf(reason)))
      .finally(() => setBusy(false));
  }, []);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await removeAccount();
      onClose();
    } catch (reason) {
      const again = reason instanceof DeletionError && reason.again;
      if (!again) console.error(reason);
      setConfirmed(!again);
      setError(again ? t.account.deleteAgain : t.account.deleteFailed);
      setBusy(false);
    }
  };

  return (
    <Modal titleId="confirm-title" onClose={onClose} busy={busy}>
      <h2 id="confirm-title">{t.account.deleteTitle}</h2>
      <p>{t.account.deleteBody}</p>
      <p>{t.account.deleteKeeps}</p>
      {!confirmed && <p class="muted account-address">{t.account.deleteGoogle(address)}</p>}
      {error && <p class="status-error" role="alert">{error}</p>}
      {confirmed ? (
        <div class="btn-row">
          <button type="button" class="btn" disabled={busy} onClick={onClose}>{t.common.cancel}</button>
          <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void remove()}>{t.account.deleteConfirm}</button>
        </div>
      ) : (
        <div class="sign-in-ways">
          <GoogleButton purpose="delete" email={address || null} disabled={busy} onProblem={say} />
          <button type="button" class="btn btn-block" disabled={busy} onClick={onClose}>{t.common.cancel}</button>
        </div>
      )}
    </Modal>
  );
}

/** What two devices disagreed about and only the learner can settle. */
export function HeldDialog({ onClose }: { onClose: () => void }) {
  const db = useDb();
  const { held } = useAccount();
  const [choice, setChoice] = useState<CardChoice>('sooner');
  /** Words the learner lets go. All others come back, which loses nothing. */
  const [letting, setLetting] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<ReadonlyMap<string, { term: string; language: LearningLanguage }>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deleted = held.filter((entry): entry is HeldWord => entry.why === 'deleted');
  const cards = held.filter((entry): entry is HeldCard => entry.why === 'card');
  const later = held.length - deleted.length - cards.length;
  // held/cards/{word}/{track}
  const cardKeys = cards.map(({ key }) => key.split('/').slice(2).join('/'));
  const cardWords = [...new Set(cardKeys.map((key) => key.split('/')[0]!))];

  useEffect(() => {
    void db.words.bulkGet(cardWords).then((words) => setNames(new Map(words.flatMap((word) => (word ? [[word.id, word] as const] : [])))));
  }, [db, cardWords.join()]);

  const letGoOf = (id: string, go: boolean) => setLetting((before) => new Set(go ? [...before, id] : [...before].filter((other) => other !== id)));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const { word } of deleted) await (letting.has(word.id) ? letGo(db, word.id) : bringBack(db, word.id));
      if (cards.length) await chooseCards(db, cardKeys, choice);
      announceLibraryChange();
      await recount();
      onClose();
    } catch (reason) {
      console.error(reason);
      // What was settled before the error is no longer asked.
      announceLibraryChange();
      void recount();
      setError(failureText(t.common.saveFailed, reason));
      setBusy(false);
    }
  };

  return (
    <Modal titleId="held-title" onClose={onClose} busy={busy}>
      <h2 id="held-title">{t.account.heldTitle}</h2>
      {deleted.length > 0 && (
        <section class="form-field">
          <h3 class="form-label">{t.account.heldDeleted}</h3>
          <ul class="list dialog-list">
            {deleted.map(({ key, word }) => (
              <li key={key} class="list-item">
                <div class="held-row">
                  <span id={`held-${word.id}`} class="row-title" {...textIn(wordLang(word.language))}>{word.article ? `${word.article} ${word.term}` : word.term}</span>
                  <fieldset class="segmented segmented-full" aria-labelledby={`held-${word.id}`} disabled={busy}>
                    {([[false, t.account.bringBack], [true, t.account.letGo]] as const).map(([go, label]) => (
                      <label key={label}>
                        <input type="radio" name={`held-${word.id}`} checked={letting.has(word.id) === go} onChange={() => letGoOf(word.id, go)} />
                        <span>{label}</span>
                      </label>
                    ))}
                  </fieldset>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {cards.length > 0 && (
        <section class="form-field">
          <h3 class="form-label">{t.account.heldCards(cardWords.length)}</h3>
          <p class="held-names">
            {cardWords.map((id, at) => {
              const word = names.get(id);
              return word && <span key={id}>{at > 0 && ', '}<span {...textIn(wordLang(word.language))}>{word.term}</span></span>;
            })}
          </p>
          <Options
            name="held-cards"
            label={t.account.heldCards(cardWords.length)}
            value={choice}
            disabled={busy}
            onChange={setChoice}
            options={[
              { value: 'sooner', title: t.account.cardSooner, detail: t.account.cardSoonerDetail },
              { value: 'device', title: t.account.cardDevice, detail: t.account.cardDeviceDetail },
              { value: 'account', title: t.account.cardAccount, detail: t.account.cardAccountDetail },
            ]}
          />
          <p class="form-hint">{t.account.cardsKeep}</p>
        </section>
      )}
      {later > 0 && <p class="form-hint">{t.account.heldLater}</p>}
      {error && <p class="status-error" role="alert">{error}</p>}
      <div class="btn-row">
        <button type="button" class="btn" disabled={busy} onClick={onClose}>{t.common.close}</button>
        {deleted.length + cards.length > 0 && <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void save()}>{t.common.save}</button>}
      </div>
    </Modal>
  );
}

/** What was settled without a question, by name. */
export function NoticesDialog({ onClose }: { onClose: () => void }) {
  const { notices } = useAccount();
  return (
    <Modal titleId="notices-title" onClose={onClose}>
      <h2 id="notices-title">{t.account.noticesTitle}</h2>
      {/* Nothing in it can be focused, so the list itself can, or the keyboard could not scroll it. */}
      <ul class="list dialog-list" tabIndex={0} aria-labelledby="notices-title">
        {notices.map(({ id, kind, name }) => (
          <Row key={`${kind}/${id}`} title={<span dir="auto">{name}</span>} detail={t.account.notices[kind as keyof typeof t.account.notices]} />
        ))}
      </ul>
      <div class="btn-row">
        <button type="button" class="btn" onClick={() => {
          clearNotices();
          onClose();
        }}>{t.account.clearNotices}</button>
        <button type="button" class="btn btn-primary" onClick={onClose}>{t.common.close}</button>
      </div>
    </Modal>
  );
}

/** What stayed behind, why, and the way to it. */
export function WaitingDialog({ onClose }: { onClose: () => void }) {
  const db = useDb();
  const { waiting } = useAccount();
  const [places, setPlaces] = useState<readonly WaitingPlace[] | null>(null);

  useEffect(() => {
    let active = true;
    placesOf(db, waiting).then((found) => active && setPlaces(found), (reason: unknown) => {
      console.error(reason);
      if (active) setPlaces(waiting.map((entry) => ({ ...entry, wordId: null, collectionId: null })));
    });
    return () => {
      active = false;
    };
  }, [db, waiting]);

  return (
    <Modal titleId="waiting-title" onClose={onClose}>
      <h2 id="waiting-title">{t.account.waitingTitle}</h2>
      <p>{t.account.waitingBody}</p>
      {places === null ? (
        <LoadingState />
      ) : (
        <ul class="list dialog-list">
          {places.map(({ table, key, name, reason, wordId, collectionId }) => (
            <Row
              key={`${table}/${key}`}
              title={<span dir="auto">{table === 'meta' ? t.account.waitingSettings : name || t.account.waitingOther}</span>}
              detail={t.account.waitingReasons[reason as keyof typeof t.account.waitingReasons]}
              {...(wordId ? { href: hrefForWord(wordId) } : collectionId ? { href: hrefForCollection(collectionId) } : {})}
            />
          ))}
        </ul>
      )}
      <div class="btn-row">
        <button type="button" class="btn btn-primary" onClick={onClose}>{t.common.close}</button>
      </div>
    </Modal>
  );
}
