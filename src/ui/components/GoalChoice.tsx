import { DAILY_GOALS, goalTarget, isOffered, type DailyGoal } from '../../core/dailyGoal';
import { formatCount } from '../../i18n/format';
import { t } from '../../i18n/strings';

/**
 * The daily goals as the numbers they are, the same in the welcome and in Settings: one segmented control of
 * real radio buttons, whose chosen surface slides. A screen reader hears what each number counts.
 * A goal kept from before that is no longer offered leaves nothing chosen.
 */
export function GoalChoice({ value, name, labelledBy, full = false, onChange }: { value: DailyGoal | null; name: string; labelledBy: string; full?: boolean; onChange: (goal: DailyGoal) => void }) {
  return (
    <fieldset class={`segmented goal-choice ${full ? 'segmented-full' : ''}`} aria-labelledby={labelledBy}>
      {value !== null && isOffered(value) && <span class="goal-thumb" style={{ '--goal-at': DAILY_GOALS.indexOf(value) }} aria-hidden="true" />}
      {DAILY_GOALS.map((goal) => {
        const target = goalTarget(goal)!;
        return (
          <label key={goal}>
            <input type="radio" name={name} value={goal} checked={value === goal} onChange={() => onChange(goal)} aria-label={t.goal.perDay(target)} />
            <span>{formatCount(target)}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
