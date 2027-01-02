import { useEffect, useRef } from 'preact/hooks';

const CHECK_MS = 30_000;

/**
 * Runs when what is on screen may have gone out of date: the app comes back into view, as an installed app left open
 * overnight does, or `changesAt` passes while it is being looked at. Never while it is hidden.
 */
export function useReturn(refresh: () => void, changesAt: number | null): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === 'visible') latest.current();
    };
    document.addEventListener('visibilitychange', onReturn);
    // A page kept whole by the browser's back button comes back without a visibility change.
    addEventListener('pageshow', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      removeEventListener('pageshow', onReturn);
    };
  }, []);
  useEffect(() => {
    if (changesAt === null) return;
    // Asked again and again rather than timed once: a sleeping device stops its timers.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() >= changesAt) latest.current();
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [changesAt]);
}
