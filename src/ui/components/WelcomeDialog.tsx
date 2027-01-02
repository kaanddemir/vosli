import { returnedFor } from '../../account/return';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_DAILY_GOAL, type DailyGoal } from '../../core/dailyGoal';
import { hasStarters, LEARNING_LANGUAGES, type LearningLanguage } from '../../core/languages/capabilities';
import type { StarterMeaningLanguage } from '../../data/starter';
import { formatCount } from '../../i18n/format';
import { applyLocale, currentLocale, DOCUMENT_LANG, LOCALE_NAMES, type Locale } from '../../i18n/locale';
import { t } from '../../i18n/strings';
import { GoalChoice } from './GoalChoice';
import { Icon } from './Icon';
import { failureText } from '../failureText';
import { syncText, useAccount } from '../account';
import { later } from './later';
import { StarterDialog } from './StarterDialog';

const SignInDialog = later(() => import('./SignInDialog').then((module) => module.default), { quiet: true });

/** How the learner wants to begin. Only starter adds anything; the others only choose where the app opens. */
export type WelcomeStart = 'starter' | 'import' | 'scratch';

export interface WelcomeChoice {
  locale: Locale;
  language: LearningLanguage;
  goal: DailyGoal;
  start: WelcomeStart;
  /** The language A1 Essentials gives its meanings in, when it was chosen. */
  meanings?: StarterMeaningLanguage;
}

/** The interface languages in the order the welcome offers them: English, the default, first. */
const WELCOME_LOCALES: readonly Locale[] = ['en', 'tr', 'de'];
const STEPS = 4;
type Step = 1 | 2 | 3 | 4;

/**
 * One step. All of them are always in the page, stacked in the same place, so the dialog is as tall as the tallest
 * and never changes size between them. Only the current one is shown, read and reachable: the others are inert,
 * which takes them out of the accessibility tree and the focus order and lets go of any focus held inside them.
 * aria-hidden would add nothing, and on a step whose button was just pressed it would hide focused content.
 */
function WelcomeStep({ active, title, support, children }: { active: boolean; title: string; support?: string; children: ComponentChildren }) {
  return (
    <section class={active ? 'welcome-step welcome-step-active' : 'welcome-step'} inert={!active}>
      <img class="welcome-fox" src="./icons/vosli-mark.svg" alt="" />
      <div class="welcome-heading">
        <h2 id={active ? 'welcome-title' : undefined} tabIndex={-1}>{title}</h2>
        {support && <p class="welcome-text">{support}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * The first start, over the real Home screen, in four short steps with one purpose each: the two languages, what
 * Vosli is, the daily goal, and how to begin. Trying an interface language translates the dialog at once, but nothing is saved
 * until a way to begin is chosen. Nothing else closes the dialog: not Escape, not the backdrop, not a browser's
 * repeated Escape.
 *
 * Continue leads on without an account. Whoever has one signs in from the first step, or arrives with `signIn` from the
 * website; the words of the account then end the welcome by themselves.
 */
export function WelcomeDialog({ signIn, onDone }: { signIn: boolean; onDone: (choice: WelcomeChoice) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const finished = useRef(false);
  const firstStep = useRef(true);
  const [step, setStep] = useState<Step>(1);
  const [locale, setLocale] = useState<Locale>(currentLocale);
  const [language, setLanguage] = useState<LearningLanguage | null>(null);
  const [goal, setGoal] = useState<DailyGoal>(DEFAULT_DAILY_GOAL);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const [confirming, setConfirming] = useState(false);
  const [signing, setSigning] = useState(signIn || returnedFor() === 'signIn');
  const account = useAccount();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // Where supported, the browser offers no way to close it at all.
    element.setAttribute('closedby', 'none');
    element.showModal();
    // The chosen interface language holds the focus, so the first arrow key moves between languages.
    element.querySelector<HTMLInputElement>('input[name="welcome-locale"]:checked')?.focus();
    // Leaving, the dialog closes first, so the page behind can take focus again, and hands it to the screen the
    // chosen start opened.
    return () => {
      finished.current = true;
      if (element.open) element.close();
      document.getElementById('main')?.focus();
    };
  }, []);

  // A new step starts at its heading, so a screen reader reads it from the top and Tab goes on from there. Moved
  // as the step changes, before paint, so focus never rests on the page or on a step that has just gone inert.
  useLayoutEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    dialog.current?.querySelector<HTMLElement>('.welcome-step-active h2')?.focus();
    dialog.current?.scrollTo?.({ top: 0 });
  }, [step]);

  const offersStarter = !language || hasStarters(language);

  const tryLocale = (next: Locale) => {
    setLocale(next);
    setFailed(null);
    applyLocale(next);
  };

  /**
   * The last step's buttons sit where Continue was, so the second click of a double-click on Continue lands on one of them.
   * That click is not a choice.
   */
  const finish = async (start: WelcomeStart, event: MouseEvent) => {
    if (!language || saving || event.detail > 1) return;
    setSaving(true);
    setFailed(null);
    try {
      await onDone({ locale, language, goal, start });
      finished.current = true;
    } catch (error) {
      console.warn('Could not save the first-start choice', error);
      setFailed(error);
      setSaving(false);
    }
  };

  /** A1 Essentials adds words, so it is confirmed first, in the same dialog as anywhere else in the app. */
  const confirmStarter = async (meanings: StarterMeaningLanguage) => {
    if (!language) return;
    await onDone({ locale, language, goal, start: 'starter', meanings });
    finished.current = true;
  };

  return (
    <dialog
      ref={dialog}
      class="welcome-dialog"
      aria-labelledby="welcome-title"
      data-step={step}
      onCancel={(event) => event.preventDefault()}
      onClose={() => {
        // Some browsers close a dialog on a second Escape whatever the page says. It comes straight back.
        if (!finished.current) dialog.current?.showModal();
      }}
    >
      <div class="dialog-body">
        <div class="welcome-progress">
          {step > 1 ? (
            <button type="button" class="icon-btn welcome-back" aria-label={t.welcome.back} title={t.welcome.back} disabled={saving} onClick={() => setStep((step - 1) as Step)}>
              <Icon name="back" />
            </button>
          ) : (
            <span class="welcome-back" aria-hidden="true" />
          )}
          <span class="welcome-bars" aria-hidden="true">
            {Array.from({ length: STEPS }, (_, index) => (
              <span key={index} class={index < step ? 'welcome-bar welcome-bar-done' : 'welcome-bar'} />
            ))}
          </span>
          <span class="welcome-count" aria-hidden="true">{formatCount(step)}/{formatCount(STEPS)}</span>
          <span class="visually-hidden">{t.welcome.step(step, STEPS)}</span>
        </div>
        <div class="welcome-steps">
          <WelcomeStep active={step === 1} title={t.welcome.title}>
            <div class="welcome-group">
              <span class="welcome-label" id="welcome-interface">{t.welcome.interface}</span>
              <fieldset class="segmented segmented-full" aria-labelledby="welcome-interface">
                {WELCOME_LOCALES.map((option) => (
                  <label key={option}>
                    <input type="radio" name="welcome-locale" value={option} checked={locale === option} onChange={() => tryLocale(option)} />
                    {/* Each name in its own language, and read in that language. */}
                    <span lang={DOCUMENT_LANG[option]}>{LOCALE_NAMES[option]}</span>
                  </label>
                ))}
              </fieldset>
            </div>
            <div class="welcome-group">
              <span class="welcome-label" id="welcome-learning">{t.welcome.learning}</span>
              <fieldset class="segmented segmented-full" aria-labelledby="welcome-learning">
                {LEARNING_LANGUAGES.map((option) => (
                  <label key={option}>
                    <input type="radio" name="welcome-language" value={option} checked={language === option} onChange={() => setLanguage(option)} />
                    <span>{t.lang[option].name}</span>
                  </label>
                ))}
              </fieldset>
            </div>
            {account.email && (
              <div class="welcome-group" role="status">
                <span class="welcome-label">{t.account.signedInAs}</span>
                <p class="welcome-account">
                  <Icon name="check" />
                  <span>{account.email}</span>
                </p>
                {/* In step is the normal state and says nothing here; only what still happens does. */}
                {account.status !== 'done' && <p class="form-hint">{syncText(account)}</p>}
              </div>
            )}
            <div class="welcome-actions">
              <button type="button" class="btn btn-primary btn-block" disabled={!language} onClick={() => setStep(2)} data-testid={step === 1 ? 'welcome-continue' : undefined}>
                {t.welcome.continue}
              </button>
              {!account.email && <button type="button" class="link-btn welcome-scratch" onClick={() => setSigning(true)}>{t.account.signIn}</button>}
            </div>
          </WelcomeStep>
          <WelcomeStep active={step === 2} title={t.welcome.introTitle}>
            <ul class="welcome-points">
              {(['add', 'organize', 'practice'] as const).map((point) => (
                <li key={point}>
                  <Icon name="check" />
                  <span>{t.welcome.points[point]}</span>
                </li>
              ))}
            </ul>
            <div class="welcome-actions">
              <button type="button" class="btn btn-primary btn-block" onClick={() => setStep(3)} data-testid={step === 2 ? 'welcome-continue' : undefined}>
                {t.welcome.continue}
              </button>
            </div>
          </WelcomeStep>
          <WelcomeStep active={step === 3} title={t.goal.title} support={t.goal.support}>
            <div class="welcome-group">
              <span class="visually-hidden" id="welcome-goal">{t.goal.label}</span>
              <GoalChoice value={goal} name="welcome-goal" labelledBy="welcome-goal" full onChange={setGoal} />
            </div>
            <div class="welcome-actions">
              <button type="button" class="btn btn-primary btn-block" onClick={() => setStep(4)} data-testid={step === 3 ? 'welcome-continue' : undefined}>
                {t.welcome.continue}
              </button>
            </div>
          </WelcomeStep>
          <WelcomeStep active={step === 4} title={t.welcome.startTitle} support={t.welcome.startSupport}>
            {/* One main way in, one alternative where there is a starter set, and a quiet way out, in the place Continue held. */}
            <div class="welcome-actions">
              {failed !== null && <p class="status-error" role="alert">{failureText(t.welcome.failed, failed)}</p>}
              {offersStarter && (
                <button type="button" class="btn btn-primary btn-block" disabled={saving} onClick={(event) => {
                  if (event.detail <= 1) setConfirming(true);
                }}>
                  {t.welcome.starterTitle}
                </button>
              )}
              <button type="button" class={offersStarter ? 'btn btn-block' : 'btn btn-primary btn-block'} disabled={saving} onClick={(event) => void finish('import', event)}>
                {t.welcome.importTitle}
              </button>
              {/* The quiet way in: no set and no file, just the app. */}
              <button type="button" class="link-btn welcome-scratch" disabled={saving} onClick={(event) => void finish('scratch', event)}>
                {t.welcome.scratchTitle}
              </button>
            </div>
          </WelcomeStep>
        </div>
      </div>
      {signing && !account.email && <SignInDialog onClose={() => setSigning(false)} onDone={() => setSigning(false)} />}
      {confirming && language && hasStarters(language) && <StarterDialog language={language} onConfirm={confirmStarter} onClose={() => setConfirming(false)} />}
    </dialog>
  );
}
