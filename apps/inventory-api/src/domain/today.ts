/** Calendar date in UTC (A-19: lot expiry has no time-zone setting). */
export const todayUtc = (now: Date = new Date()): string => now.toISOString().slice(0, 10);
