import { useRef, useState } from 'preact/hooks';
import { repairFutureRecords, type FutureRecords } from '../../data/clockRepair';
import { afterDataReplaced, saveResetNotice } from '../../data/reset';
import { formatCount, formatDate } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { useDb } from '../dbContext';
import { saveBackup } from '../saveBackup';
import { ConfirmDialog } from './Modal';

/**
 * Asks whether today's date is right before anything is moved: records dated later than now came from a wrong clock,
 * but only the learner knows whether that clock is the one showing now.
 */
export function ClockRepairDialog({ now, found, onClose }: { now: number; found: FutureRecords; onClose: () => void }) {
  const db = useDb();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const running = useRef(false);

  const repair = async () => {
    // A ref, because a double click fires twice before state can update.
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await saveBackup(db, Date.now(), 'before-repair');
      await repairFutureRecords(db, Date.now());
    } catch (error) {
      console.warn('Could not repair dates', error);
      running.current = false;
      setBusy(false);
      setFailed(true);
      return;
    }
    // Screens, open sessions and other tabs still hold the old schedules, so all of them start over.
    afterDataReplaced();
    saveResetNotice('repaired');
    location.reload();
  };

  return (
    <ConfirmDialog
      title={t.clock.title}
      body={
        <>
          {/* The one thing to decide on, so it is the largest thing here. */}
          <p class="clock-date" data-testid="clock-today">{formatDate(now)}</p>
          <p class="dialog-warning">{t.clock.body}</p>
          {(found.answers > 0 || found.words > 0) && (
            <dl class="summary">
              {found.answers > 0 && (
                <>
                  <dt>{t.clock.answers}</dt>
                  <dd>{formatCount(found.answers)}</dd>
                </>
              )}
              {found.words > 0 && (
                <>
                  <dt>{t.clock.words}</dt>
                  <dd>{formatCount(found.words)}</dd>
                </>
              )}
            </dl>
          )}
          <p class="dialog-warning">{t.clock.wrong}</p>
          <p class="dialog-warning clock-note">{t.clock.safetyCopy}</p>
        </>
      }
      confirmLabel={t.clock.confirm}
      error={failed ? t.clock.failed : null}
      busy={busy}
      onConfirm={() => void repair()}
      onCancel={onClose}
    />
  );
}
