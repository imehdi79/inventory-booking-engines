import { addDays, type CancellationPolicyCode } from '@repo/contracts';

export interface PenaltyInput {
  checkIn: string;
  /** The property local date (`localDate(tz, now)`). */
  today: string;
  rooms: number;
  /** Per-room amounts of the first night. */
  firstNight: { net: number; sell: number };
  /** Per-room totals of the whole stay. */
  stay: { net: number; sell: number };
}

export interface Penalty {
  free: boolean;
  penaltyNet: number;
  penaltySell: number;
}

const FREE: Penalty = { free: true, penaltyNet: 0, penaltySell: 0 };

/** Registry keyed by the rate plan cancellation_policy (no switch ladder). */
export const cancellationPolicies: Record<CancellationPolicyCode, (i: PenaltyInput) => Penalty> = {
  FLEX_2D_FIRST_NIGHT: (i) =>
    i.today <= addDays(i.checkIn, -2)
      ? FREE
      : {
          free: false,
          penaltyNet: i.firstNight.net * i.rooms,
          penaltySell: i.firstNight.sell * i.rooms,
        },
  NON_REFUNDABLE: (i) => ({
    free: false,
    penaltyNet: i.stay.net * i.rooms,
    penaltySell: i.stay.sell * i.rooms,
  }),
};

/** Cancelling a held (unpaid) booking is always free. */
export function cancellationPenalty(
  status: string,
  policy: CancellationPolicyCode,
  input: PenaltyInput,
): Penalty {
  return status === 'held' ? FREE : cancellationPolicies[policy](input);
}
