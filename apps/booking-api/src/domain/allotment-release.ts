import { addDays } from '@repo/contracts';

/** An unreleased night is due once `night - releaseDays <= property-local today`. */
export const isReleaseDue = (night: string, releaseDays: number, localToday: string): boolean =>
  addDays(night, -releaseDays) <= localToday;

export interface ReleasePlan {
  newAllotted: number;
  /** Rooms returned to free sale (subtract from room_nights.allotted). */
  returned: number;
}

/** Shrinks an allotment to what is used: allotted := sold + held. */
export function planRelease(row: { allotted: number; sold: number; held: number }): ReleasePlan {
  const newAllotted = row.sold + row.held;
  return { newAllotted, returned: row.allotted - newAllotted };
}
