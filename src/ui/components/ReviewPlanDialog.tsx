import type { PlanPreview } from '../../data/smartReview';
import { formatCount, formatTime } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { Icon } from './Icon';
import { LearningCalendar } from './LearningCalendar';
import { Modal } from './Modal';

interface Props {
  /** The moment the plan was read for. */
  now: number;
  plan: PlanPreview;
  /** Words an open warning holds back, so an empty session is named for what it is rather than called done. */
  flagged: number;
  /** Learning has begun, so an empty session means everything is done for now. */
  studied: boolean;
  onClose: () => void;
}

/**
 * What the next Smart Review session holds, and what waits beyond it. The session is the one number to act on, so
 * it leads; what it is made of sits right under it, and the totals come last, past a divider, as context. The
 * calendar looks back instead, so it stands apart: beside all of that where there is room, below it where not.
 */
export function ReviewPlanDialog({ now, plan, flagged, studied, onClose }: Props) {
  const parts = [
    { key: 'new', value: plan.sessionNewWords, label: t.reviewPlan.newWords(plan.sessionNewWords), always: true },
    { key: 'reviews', value: plan.sessionReviews, label: t.reviewPlan.reviews(plan.sessionReviews), always: true },
    { key: 'skills', value: plan.sessionNewSkills, label: t.reviewPlan.newSkills(plan.sessionNewSkills), always: false },
  ].filter((part) => part.always || part.value > 0);
  // The most useful true thing first: nothing is called done while a card is still coming back today.
  const empty = plan.laterAt !== null ? t.home.laterStatus(formatTime(plan.laterAt)) : plan.goalMet ? t.goal.met : flagged > 0 ? t.home.flaggedStatus(flagged) : studied ? t.home.doneStatus : t.reviewPlan.session(0);

  return (
    <Modal titleId="plan-title" wide onClose={onClose}>
      <div class="plan-head">
        {/* First, so it floats beside the title and holds the initial focus. */}
        <button type="button" class="icon-btn plan-close" aria-label={t.common.close} title={t.common.close} onClick={onClose}>
          <Icon name="close" />
        </button>
        <h2 id="plan-title" class="plan-title">{t.reviewPlan.title}</h2>
      </div>

      <div class="plan-columns">
        <div class="plan-stats">
          {plan.session > 0 ? (
            <>
              <p class="plan-hero" data-testid="plan-hero">
                <strong>{formatCount(plan.session)}</strong>
                <span>{t.reviewPlan.session(plan.session)}</span>
              </p>
              <dl class="plan-split" data-testid="plan-session">
                {parts.map((part) => (
                  <div key={part.key}>
                    <dt>{part.label}</dt>
                    <dd>{formatCount(part.value)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p class="plan-hero plan-hero-empty" data-testid="plan-hero">{empty}</p>
          )}

          <section class="plan-overall" aria-labelledby="plan-overall">
            <h3 id="plan-overall">{t.reviewPlan.overall}</h3>
            <dl class="summary plan-summary" data-testid="plan-beyond">
              {(
                [
                  [t.reviewPlan.today, t.goal.progress(plan.introduced, plan.goal)],
                  [t.reviewPlan.dueNow, formatCount(plan.dueNow)],
                  // Said only when there is something to come back for.
                  ...(plan.later > 0 ? [[t.reviewPlan.later, formatCount(plan.later)] as const] : []),
                  [t.reviewPlan.tomorrow, formatCount(plan.tomorrow)],
                  [t.reviewPlan.notStarted, formatCount(plan.notStarted)],
                ] as const
              ).map(([label, value]) => (
                <>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </>
              ))}
            </dl>
          </section>
        </div>
        <LearningCalendar now={now} goal={plan.goal} />
      </div>
    </Modal>
  );
}
