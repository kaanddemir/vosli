import { onLibraryChange } from '../../account/state';
import { reminderText, useAccount } from '../account';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { loadValidator, peekValidator } from '../../dictionary/loadDictionary';
import { findFutureRecords, type FutureRecords } from '../../data/clockRepair';
import { isBackupDue } from '../../data/repository';
import { takeResetNotice } from '../../data/reset';
import { loadReviewData, overviewOf, type ReviewOverview } from '../../data/smartReview';
import { formatDay } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { ClockRepairDialog } from '../components/ClockRepairDialog';
import { StarterDialog } from '../components/StarterDialog';
import { ReviewPlanDialog } from '../components/ReviewPlanDialog';
import { HomeScene } from '../components/HomeScene';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { useDb } from '../dbContext';
import { hrefFor, hrefForCollection } from '../router';
import { hasStarters } from '../../core/languages/capabilities';
import { useReturn } from '../useReturn';
import { useLearningLanguage } from '../workspace';
import { studyDayStart } from '../../core/studyDay';

interface Summary extends ReviewOverview {
  backupDue: boolean;
  /** Records dated later than now, by a clock that was wrong then or is now. */
  future: FutureRecords | null;
  /**
   * Whether the warnings behind the numbers are known yet. A warning can only lower a count, so while
   * it is still being looked up the screen says what to do next without stating a number.
   */
  checking: boolean;
}

/** A dictionary already in memory answers at once, and a brief wait saves a visible change of title. */
const DICTIONARY_PEEK_MS = 120;
const DICTIONARY_PRELOAD_MS = 2000;

/** The size of the Dictionary. It counts words themselves, so schedules and collections have no say in it. */

export function HomeScreen() {
  const db = useDb();
  const language = useLearningLanguage();
  const [summary, setSummary] = useState<Summary | null>(null);
  // Everything below is read for this moment. It moves on when the learner comes back, so an app left open overnight
  // shows today, not yesterday.
  const [now, setNow] = useState(() => Date.now());
  const [resetNotice] = useState(takeResetNotice);
  const [offering, setOffering] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);

  useEffect(() => {
    let active = true;
    let preload = 0;
    void (async () => {
      // A backup holds every language, so the reminder looks at them all.
      const [backupDue, future] = await Promise.all([isBackupDue(db, now), findFutureRecords(db, now)]);
      const show = (overview: ReviewOverview, checking: boolean) => {
        if (active) setSummary({ ...overview, checking, backupDue, future });
      };
      const stored = await loadReviewData(db, null, language, now);
      // An empty library has nothing to check, and a stored result for exactly these words is as good as a new one.
      if (stored.words.length === 0 || stored.checked) {
        const overview = overviewOf(stored, now);
        show(overview, false);
        // So that opening a session does not have to wait for it. Parsing takes a moment, so not while the screen is settling.
        if (overview.due + overview.fresh > 0) preload = window.setTimeout(() => void loadValidator(language), DICTIONARY_PRELOAD_MS);
        return;
      }
      const quick = await peekValidator(language, DICTIONARY_PEEK_MS);
      if (quick === undefined) show(overviewOf(stored, now), true);
      // Null means the dictionary could not load. A session then holds nothing back either, so the numbers still match it.
      const validate = quick === undefined ? await loadValidator(language) : quick;
      if (active) show(overviewOf(await loadReviewData(db, validate, language, now), now), false);
    })();
    return () => {
      active = false;
      clearTimeout(preload);
    };
  }, [db, now, language]);

  const midnight = new Date(now).setHours(24, 0, 0, 0);
  useReturn(useCallback(() => setNow(Date.now()), []), Math.min(midnight, studyDayStart(now, 1), summary?.plan.laterAt ?? Infinity));

  const accountReminder = reminderText(useAccount());
  useEffect(() => onLibraryChange(() => setNow(Date.now())), []);

  const settings = (
    <a class="icon-btn only-compact" href={hrefFor('settings')} aria-label={t.nav.settings} title={t.nav.settings}>
      <Icon name="settings" />
    </a>
  );

  return (
    <Screen title={null} actions={settings} width="stage">
      {/* Nothing is drawn until the counts are known, so the statement never swaps or jumps. */}
      {summary && (
        <div class="today">
          <p class="eyebrow">{formatDay(now)}</p>
          <h1 class="today-title">{t.home.title}</h1>
          {/* The open workspace's words; its city says which language it is. */}
          <p class="today-support" data-testid="home-workspace">{t.home.workspace(summary.words)}</p>
          {summary.words === 0 ? (
            // Both need words. They are shown, but only Import can be pressed, so only it carries the accent.
            <div class="today-actions">
              <button type="button" class="btn btn-block" disabled>{t.home.smartReview}</button>
              <div class="today-secondary">
                <button type="button" class="btn" disabled>{t.home.freePractice}</button>
                <a class="btn btn-primary" href={hrefFor('import')}>{t.nav.import}</a>
              </div>
            </div>
          ) : (
            <div class="today-actions">
              <a class="btn btn-primary btn-block" href={hrefFor('review')}>{t.home.smartReview}</a>
              <div class="today-secondary">
                <a class="btn" href={hrefFor('practice')}>{t.home.freePractice}</a>
                <a class="btn" href={hrefFor('import')}>{t.nav.import}</a>
              </div>
            </div>
          )}
          {/* An empty workspace can still start with the starter set, if the welcome was left for later. */}
          {summary.words === 0 && hasStarters(language) && (
            <button type="button" class="today-reminder" onClick={() => setOffering(true)}>
              <span>{t.starter.homeOffer}</span>
              <Icon name="forward" />
            </button>
          )}
          {/* The plan holds the numbers, so Home stays a place to start from. It waits for the counts, keeping its line meanwhile. */}
          <div class="today-status">
            {summary.words > 0 && !summary.checking && (
              <button type="button" class="plan-btn" aria-haspopup="dialog" onClick={() => setPlanOpen(true)}>
                <Icon name="calendar" />
                <span>{t.reviewPlan.title}</span>
                <Icon name="forward" />
              </button>
            )}
          </div>
          {summary.future && (
            <button type="button" class="today-reminder" aria-haspopup="dialog" onClick={() => setRepairing(true)}>
              <span>{t.clock.offer}</span>
              <Icon name="forward" />
            </button>
          )}
          {/* One thing at a time: a repair saves a backup of its own first. */}
          {accountReminder && !summary.future && (
            <a class="today-reminder" href={hrefFor('account')}>
              <span>{accountReminder}</span>
              <Icon name="forward" />
            </a>
          )}
          {summary.backupDue && !summary.future && !accountReminder && (
            <a class="today-reminder" href={hrefFor('settings')}>
              <span>{t.home.backupDue}</span>
              <Icon name="forward" />
            </a>
          )}
          {resetNotice && (
            <p class={`today-notice ${resetNotice === 'partial' ? 'status-error' : 'status-ok'}`} role="status">
              {resetNotice === 'partial' ? t.settings.resetPartial : resetNotice === 'restored' ? t.restore.done : resetNotice === 'repaired' ? t.clock.done : t.settings.resetDone}
            </p>
          )}
          <HomeScene />
        </div>
      )}
      {repairing && summary?.future && <ClockRepairDialog now={now} found={summary.future} onClose={() => setRepairing(false)} />}
      {planOpen && summary && <ReviewPlanDialog now={now} plan={summary.plan} flagged={summary.flagged} studied={summary.studied} onClose={() => setPlanOpen(false)} />}
      {offering && hasStarters(language) && <StarterDialog language={language} onClose={() => setOffering(false)} onAdded={({ collection }) => (location.hash = hrefForCollection(collection.id))} />}
    </Screen>
  );
}
