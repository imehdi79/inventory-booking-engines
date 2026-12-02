import { useEffect, useState } from 'react';

/** Whole seconds left until `iso`, ticking every second; never below 0. */
export function useCountdown(iso: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.floor((Date.parse(iso) - now) / 1000));
}
