import { useState } from 'preact/hooks';
import { studyMonth } from '../../core/studyCalendar';
import { studyDayStart } from '../../core/studyDay';
import { loadLearnedDays } from '../../data/smartReview';
import { formatCount, formatMonth, formatMonthDay, weekdayNames, weekStart } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { useDb } from '../dbContext';
import { useLoad } from '../useLoad';
import { useLearningLanguage } from '../workspace';
import { Icon } from './Icon';

/** How much of the day's goal was met, as a ring that is full once it is reached and says nothing of what went beyond. */
function Ring({ done }: { done: number }) {
  return (
    <svg class="calendar-ring" viewBox="0 0 36 36">
      <circle class="calendar-track" cx="18" cy="18" r="16.5" />
      {done > 0 && <circle class="calendar-fill" cx="18" cy="18" r="16.5" pathLength={100} stroke-dasharray={`${Math.min(1, done) * 100} 100`} />}
    </svg>
  );
}

/**
 * The new words of each day against that day's goal, one month at a time. Days are study days, so before four in the
 * morning today is still yesterday. A day with nothing on it is a plain number, never an empty ring to be made up for.
 */
export function LearningCalendar({ now, goal }: { now: number; goal: number | null }) {
  const db = useDb();
  const language = useLearningLanguage();
  const [offset, setOffset] = useState(0);
  const month = studyMonth(now, offset, weekStart());
  const today = studyDayStart(now);
  // The days are looked up by their own moment, so while another month is being read none shows a ring that is not its.
  const { state } = useLoad(() => loadLearnedDays(db, language, month.from, month.to), [db, language, now, month.from]);

  const dayCell = (day: number) => {
    const learned = state.status === 'ready' ? state.data.get(day) : undefined;
    const words = learned?.words ?? 0;
    // Today is measured by the goal in force, as everywhere else in the plan.
    const target = day === today ? goal : (learned?.goal ?? null);
    const label = words > 0 ? t.reviewPlan.day(formatMonthDay(day), words, target) : undefined;
    const date = new Date(day).getDate();
    return (
      <td key={day} aria-current={day === today ? 'date' : undefined}>
        <span class={`calendar-day${day === today ? ' calendar-today' : day > today ? ' calendar-future' : ''}`} title={label} aria-hidden="true">
          {target !== null && (words > 0 || day === today) && <Ring done={words / target} />}
          {target === null && words > 0 && <span class="calendar-dot" />}
          {formatCount(date)}
        </span>
        <span class="visually-hidden">{label ?? formatCount(date)}</span>
      </td>
    );
  };

  return (
    <section class="calendar" aria-label={t.reviewPlan.calendar} data-testid="plan-calendar">
      <div class="calendar-head">
        <h3 id="calendar-month" aria-live="polite">{formatMonth(month.from)}</h3>
        <button type="button" class="icon-btn" aria-label={t.reviewPlan.previousMonth} title={t.reviewPlan.previousMonth} onClick={() => setOffset(offset - 1)}>
          <Icon name="back" />
        </button>
        {/* Marked rather than disabled at the present month, so reaching it by keyboard does not lose the focus. */}
        <button type="button" class="icon-btn" aria-label={t.reviewPlan.nextMonth} title={t.reviewPlan.nextMonth} aria-disabled={offset === 0} onClick={() => offset < 0 && setOffset(offset + 1)}>
          <Icon name="forward" />
        </button>
      </div>
      {state.status === 'error' && <p class="status-error" role="alert">{t.common.loadFailed}</p>}
      <div class="calendar-body">
        <table aria-labelledby="calendar-month">
          <thead>
            <tr>
              {weekdayNames().map(({ short, long }) => (
                <th key={long} scope="col" aria-label={long}>{short}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {month.weeks.map((week, i) => (
              <tr key={i}>{week.map((day, column) => (day === null ? <td key={column} /> : dayCell(day)))}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
