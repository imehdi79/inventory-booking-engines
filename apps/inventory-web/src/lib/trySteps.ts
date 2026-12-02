import type { TryThisStep } from '@repo/ui';

export const TRY_STEPS: TryThisStep[] = [
  {
    title: 'Carl: no costs, scoped writes',
    detail:
      'Log in as Carl. Stock has no cost columns. Receive 10 x GLV-NIT-M in Amsterdam, then try Rotterdam: 403.',
    to: '/operations',
  },
  {
    title: 'Carl: FEFO issue',
    detail:
      'Issue 30 x SAL-500 in Amsterdam. The picks skip the expired lot and take L-NEAR first.',
    to: '/operations',
  },
  {
    title: 'Carl and Marco: maker-checker',
    detail:
      'Request a -40 adjustment of COF-1KG (about 740 EUR): it waits. Log in as Marco and approve it.',
    to: '/approvals',
  },
  {
    title: 'Ava: valuation and integrity',
    detail: 'Log in as Ava. Open Valuation, then Integrity: green.',
    to: '/valuation',
  },
  {
    title: 'Race demo',
    detail: 'Run 50 attempts for the last 10 units: exactly 10 green dots.',
    to: '/race',
  },
];
