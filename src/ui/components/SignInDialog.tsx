import { useEffect, useState } from 'preact/hooks';
import { claim, signInReturned } from '../../account/control';
import type { SignInProblem } from '../../account/service';
import { requestPersistence } from '../../data/persistence';
import { currentLocale, websiteUrl } from '../../i18n/locale';
import { t } from '../../i18n/strings';
import { GoogleButton, problemOf } from './GoogleButton';
import { Modal } from './Modal';
import { LoadingState } from './Screen';

/** Signing in and creating an account are one way, with Google. Coming back from there, the page opens this again to finish. */
export default function SignInDialog({ email = null, onClose, onDone }: { /** The account that was signed in to before. */ email?: string | null; onClose: () => void; onDone: () => void }) {
  const [returned] = useState(() => claim('signIn'));
  const [finishing, setFinishing] = useState(returned !== null);
  const [problem, setProblem] = useState<SignInProblem | null>(null);

  useEffect(() => {
    if (!returned) return;
    signInReturned(returned).then(
      (done) => {
        if (!done) return setFinishing(false);
        void requestPersistence();
        onDone();
      },
      (error: unknown) => {
        setProblem(problemOf(error));
        setFinishing(false);
      },
    );
  }, []);

  return (
    <Modal titleId="sign-in-title" onClose={onClose} busy={finishing}>
      <h2 id="sign-in-title">{email ? t.account.signInAgain : t.account.signIn}</h2>
      {finishing ? (
        <LoadingState />
      ) : (
        <>
          {email ? <p class="account-address">{t.account.signInAgainAs(email)}</p> : (
            <>
              <p>{t.account.signInSupport}</p>
              <p class="form-hint">{t.account.googleSupport}</p>
            </>
          )}
          {problem && <p class="status-error" role="alert">{t.account.problems[problem]}</p>}
          <div class="sign-in-ways">
            <GoogleButton purpose="signIn" email={email} onProblem={setProblem} />
            <button type="button" class="btn btn-block" onClick={onClose}>{email ? t.common.cancel : t.account.without}</button>
          </div>
          <a class="text-link" href={`${websiteUrl(currentLocale())}privacy/`} target="_blank" rel="noopener noreferrer">{t.account.privacy}</a>
        </>
      )}
    </Modal>
  );
}
