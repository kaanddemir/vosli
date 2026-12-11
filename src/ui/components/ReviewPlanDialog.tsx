import type { PlanPreview } from '../../data/smartReview';
import { formatCount } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { Icon } from './Icon';
import { Modal } from './Modal';

interface Props {
  plan: PlanPreview;
  /** Words an open warning holds back, so an empty session is named for what it is rather than called done. */
  flagged: number;
  /** Learning has begun, so an empty session means everything is done for now. */
  studied: boolean;
  onClose: () => void;
}

/**
 * What the next Smart Review session holds, and what waits beyond it. The session is the one number to act on, so
 * it leads; what it is made of sits right under it, and the totals come last, past a divider, as context.
 */
export function ReviewPlanDialog({ plan, flagged, studied, onClose }: Props) {
  const parts = [
    { key: 'new', value: plan.sessionNewWords, label: t.reviewPlan.newWords(plan.sessionNewWords), always: true },
    { key: 'reviews', value: plan.sessionReviews, label: t.reviewPlan.reviews(plan.sessionReviews), always: true },
    { key: 'skills', value: plan.sessionNewSkills, label: t.reviewPlan.newSkills(plan.sessionNewSkills), always: false },
  ].filter((part) => part.always || part.value > 0);
  const empty = flagged > 0 ? t.home.flaggedStatus(flagged) : studied ? t.home.doneStatus : t.reviewPlan.session(0);

  return (
    <Modal titleId="plan-title" onClose={onClose}>
      <div class="plan-head">
        {/* First, so it floats beside the title and holds the initial focus. */}
        <button type="button" class="icon-btn plan-close" aria-label={t.common.close} title={t.common.close} onClick={onClose}>
          <Icon name="close" />
        </button>
        <h2 id="plan-title" class="plan-title">{t.reviewPlan.title}</h2>
      </div>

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
              [t.reviewPlan.notStarted, plan.notStarted],
              [t.reviewPlan.dueNow, plan.dueNow],
              [t.reviewPlan.tomorrow, plan.tomorrow],
            ] as const
          ).map(([label, value]) => (
            <>
              <dt>{label}</dt>
              <dd>{formatCount(value)}</dd>
            </>
          ))}
        </dl>
      </section>
    </Modal>
  );
}
