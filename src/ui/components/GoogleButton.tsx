import { useEffect, useState } from 'preact/hooks';
import { goToGoogle, SignInError } from '../../account/control';
import type { Purpose } from '../../account/return';
import type { SignInProblem } from '../../account/service';
import { t } from '../../i18n/strings';

export const problemOf = (error: unknown): SignInProblem => {
  if (error instanceof SignInError) return error.problem;
  console.error(error);
  return 'failed';
};

/**
 * Leaves for Google. Google says how such a button looks: its own colors in light and dark, and its letter unchanged
 * (public/icons/google.png is drawn from Google's own file).
 */
export function GoogleButton({ purpose, email = null, disabled = false, onProblem }: { purpose: Purpose; email?: string | null; disabled?: boolean; onProblem: (problem: SignInProblem | null) => void }) {
  const [leaving, setLeaving] = useState(false);

  // Back by the browser's own button, the page may be the very one that was left.
  useEffect(() => {
    const onShow = () => setLeaving(false);
    addEventListener('pageshow', onShow);
    return () => removeEventListener('pageshow', onShow);
  }, []);

  const leave = async () => {
    setLeaving(true);
    onProblem(null);
    try {
      await goToGoogle(purpose, email);
    } catch (error) {
      onProblem(problemOf(error));
      setLeaving(false);
    }
  };

  return (
    <button type="button" class="btn btn-block google-btn" disabled={disabled || leaving} onClick={() => void leave()}>
      <img class="google-mark" src="./icons/google.png" alt="" />
      {t.account.google}
    </button>
  );
}
