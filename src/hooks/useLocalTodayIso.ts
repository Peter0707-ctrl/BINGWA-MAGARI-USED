import { useEffect, useState } from 'react';
import { getLocalTodayIso } from '../utils/formatters';

/**
 * Returns the current Tanzania (EAT) YYYY-MM-DD date string and automatically
 * refreshes across midnight so long-open office browser tabs never show yesterday's date.
 */
export function useLocalTodayIso(): string {
  const [today, setToday] = useState<string>(() => getLocalTodayIso());

  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = getLocalTodayIso();
      setToday((prev) => (prev === current ? prev : current));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return today;
}
