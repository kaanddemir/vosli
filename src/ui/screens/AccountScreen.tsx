import { useEffect, useState } from 'preact/hooks';
import { pause, retry } from '../../account/control';
import { returnedFor } from '../../account/return';
import { accountState, sawGone } from '../../account/state';
import { formatCount, formatDateTime } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { updateNow } from '../../pwa';
import { isConnected, isStopped, syncText, useAccount } from '../account';
import { DeleteAccountDialog, HeldDialog, JoinDialog, NoticesDialog, SignOutDialog, WaitingDialog } from '../components/AccountDialogs';
import { AccountPicture } from '../components/AccountLine';
import { Icon } from '../components/Icon';
import { List, Row } from '../components/List';
import { Screen } from '../components/Screen';
import SignInDialog from '../components/SignInDialog';
import { hrefFor } from '../router';

type Dialog = 'signIn' | 'join' | 'signOut' | 'switch' | 'delete' | 'held' | 'notices' | 'waiting';

/** What each way of using Vosli offers: without an account, with one. Learning is the same; an account adds the rest. */
const OFFERED = [
  ['features', true, true],
  ['offline', true, true],
  ['devices', false, true],
  ['progress', false, true],
  ['newDevice', false, true],
] as const;

/**
 * Both ways side by side. Where it is narrow, the name of a row goes above its two marks. That takes the table apart
 * for some screen readers, so every part says what it is.
 */
function CompareTable() {
  const { label, without, with: having, yes, no, rows } = t.account.compare;
  return (
    <div class="list compare-box">
      <table class="compare" role="table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            <td role="cell" />
            <th role="columnheader" scope="col">{without}</th>
            <th role="columnheader" scope="col">{having}</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {OFFERED.map(([name, ...offered]) => (
            <tr key={name} role="row">
              <th role="rowheader" scope="row">{rows[name]}</th>
              {offered.map((has, at) => (
                <td key={at} role="cell">
                  {has ? <Icon name="check" /> : <span class="compare-none" aria-hidden="true">–</span>}
                  <span class="visually-hidden">{has ? yes : no}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The account, or what one would bring. `signIn` opens the way in at once, as the website's link does. Back from Google, it goes on where the learner left. */
export default function AccountScreen({ signIn }: { signIn: boolean }) {
  const account = useAccount();
  const { email, status, syncedAt, unsent, held, waiting, notices, progress, gone } = account;
  const [open, setOpen] = useState<Dialog | null>(() => returnedFor() ?? (signIn && !accountState().email ? 'signIn' : null));
  const [updating, setUpdating] = useState(false);
  const close = () => setOpen(null);

  // The address that opened the dialog has done its work. Reloading must not open it again.
  useEffect(() => {
    if (signIn) history.replaceState(null, '', hrefFor('account'));
  }, [signIn]);

  // It stays while the learner is here, a reload included, and is over once they leave.
  useEffect(() => () => {
    if (accountState().gone) sawGone();
  }, []);

  const dialogs = (
    <>
      {open === 'signIn' && <SignInDialog {...(email ? { email } : {})} onClose={close} onDone={() => setOpen(accountState().status === 'choice' ? 'join' : null)} />}
      {open === 'join' && <JoinDialog onClose={close} />}
      {(open === 'signOut' || open === 'switch') && <SignOutDialog switching={open === 'switch'} onClose={close} onDone={() => setOpen(open === 'switch' ? 'signIn' : null)} />}
      {open === 'delete' && <DeleteAccountDialog onClose={close} />}
      {open === 'held' && <HeldDialog onClose={close} />}
      {open === 'notices' && <NoticesDialog onClose={close} />}
      {open === 'waiting' && <WaitingDialog onClose={close} />}
    </>
  );
  const back = { href: hrefFor('settings'), label: t.settings.title };

  if (!email) {
    return (
      <>
        <Screen title={t.account.title} back={back}>
          <List>
            <Row lead={<AccountPicture />} title={gone ? t.account.goneTitle : t.account.none} detail={<span role="status">{gone ? t.account.gone : t.account.noneDetail}</span>} />
          </List>
          <CompareTable />
          <button type="button" class="btn btn-primary btn-block" onClick={() => setOpen('signIn')}>{t.account.signIn}</button>
        </Screen>
        {dialogs}
      </>
    );
  }

  const connected = isConnected(account) && status !== 'expired';
  // The dialogs keep their place in both, so signing in or out behind one does not start it over.
  return (
    <>
      <Screen title={t.account.title} back={back}>
        <List footer={progress && <p class="list-footer">{t.account.progressNote}</p>}>
          <Row lead={<AccountPicture />} title={email} detail={<span role="status" data-testid="sync-status" class={isStopped(account) ? 'status-error' : undefined}>{syncText(account)}</span>} />
          {progress && (
            <li class="account-progress">
              <div class="progress progress-reading" role="progressbar" aria-label={progress.way === 'down' ? t.account.down : t.account.up} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.share * 100)}>
                <div class="progress-fill" style={{ transform: `scaleX(${progress.share})` }} />
              </div>
            </li>
          )}
          {status === 'expired' && <Row action title={t.account.signInAgain} onClick={() => setOpen('signIn')} />}
          {status === 'update' && <Row action title={updating ? t.common.loading : t.update.apply} disabled={updating} onClick={() => {
            setUpdating(true);
            void updateNow();
          }} />}
          {status === 'storage' && <Row action title={t.account.makeRoom} href={hrefFor('dictionary')} />}
          {status === 'choice' && <Row action title={t.account.setUp} onClick={() => setOpen('join')} />}
        </List>

        {held.length + waiting.length + notices.length > 0 && (
          <List label={t.account.attention}>
            {held.length > 0 && <Row title={t.account.heldRow} value={formatCount(held.length)} chevron onClick={() => setOpen('held')} />}
            {waiting.length > 0 && <Row title={t.account.waitingRow} value={formatCount(waiting.length)} chevron onClick={() => setOpen('waiting')} />}
            {notices.length > 0 && <Row title={t.account.noticesRow} value={formatCount(notices.length)} chevron onClick={() => setOpen('notices')} />}
          </List>
        )}

        {connected && (
          <List label={t.account.sync} footer={<p id="sync-note" class="list-footer">{t.account.noBackup}</p>}>
            <li class="list-item">
              <label class="row switch-row">
                <span class="row-text"><span class="row-title">{t.account.syncSwitch}</span></span>
                <input type="checkbox" role="switch" class="switch" aria-describedby="sync-note" checked={status !== 'paused'} onChange={(event) => void pause(!event.currentTarget.checked)} />
              </label>
            </li>
            <Row title={t.account.last} value={syncedAt === null ? t.account.never : formatDateTime(syncedAt)} valueTestId="last-sync" />
            {unsent > 0 && <Row title={t.account.unsent} value={formatCount(unsent)} valueTestId="unsent" />}
            {status !== 'paused' && status !== 'update' && !progress && <Row action title={t.account.now} disabled={status === 'syncing'} onClick={retry} />}
          </List>
        )}

        <List label={t.account.manage}>
          <Row title={t.account.switch} chevron onClick={() => setOpen('switch')} />
          <Row title={t.account.signOut} chevron onClick={() => setOpen('signOut')} />
          <Row action icon="trash" title={t.account.remove} onClick={() => setOpen('delete')} />
        </List>
      </Screen>
      {dialogs}
    </>
  );
}
