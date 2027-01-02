import { t } from '../../i18n/strings';
import { isStopped, reminderText, syncText, useAccount } from '../account';
import { hrefFor } from '../router';
import { List, Row } from './List';

/** The fox stands for the learner, with an account and without. */
export const AccountPicture = () => <img class="account-picture" src="./icons/vosli-mark.svg" alt="" />;

/** The way to the account, first in Settings. */
export function AccountLine() {
  const account = useAccount();
  // Said in full where synchronization stopped, as on the account screen.
  const reminder = isStopped(account) ? syncText(account) : reminderText(account);
  return (
    <List>
      <Row
        lead={<AccountPicture />}
        title={account.email ?? t.account.none}
        detail={<span class={reminder && !account.gone ? 'status-error' : undefined}>{reminder ?? (account.email ? syncText(account) : t.account.noneDetail)}</span>}
        href={hrefFor('account')}
      />
    </List>
  );
}
