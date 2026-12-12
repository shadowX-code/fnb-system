import { useEffect, useRef } from 'react';

const INTERVAL_MS = 5000;
const MAX_READS = 24;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// The scoped list and detail reads share a cadence and a bounded budget per read owner.
export default function usePublicationPolling({ cycleKey, dueAt, read }) {
  const readRef = useRef(read);
  const budget = useRef({ cycleKey, reads: 0 });
  readRef.current = read;

  useEffect(() => {
    if (budget.current.cycleKey !== cycleKey || dueAt === null) {
      budget.current = { cycleKey, reads: 0 };
    }
    if (dueAt === null) return;
    const cycle = budget.current;
    let active = true, inFlight = false, timer, nextDue = dueAt;

    function schedule() {
      clearTimeout(timer);
      if (!active || inFlight || nextDue === null || cycle.reads >= MAX_READS || document.hidden) return;
      const wait = Math.max(INTERVAL_MS, nextDue - Date.now());
      // Large schedules are valid. Recheck the clock without reading before they are due.
      timer = setTimeout(wait > MAX_TIMEOUT_MS ? schedule : tick, Math.min(wait, MAX_TIMEOUT_MS));
    }

    async function tick() {
      if (!active || document.hidden) return;
      inFlight = true;
      cycle.reads += 1;
      try {
        nextDue = await readRef.current();
      } catch {
        // Each read owner applies its own error and permission behavior.
        nextDue = null;
      } finally {
        inFlight = false;
        schedule();
      }
    }

    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [cycleKey, dueAt]);
}
