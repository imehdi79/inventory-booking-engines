import { BOOKING_TRANSITIONS, type BookingStatus } from '@repo/contracts';
import { AppError } from '@repo/server-kit';

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  BOOKING_TRANSITIONS[from].includes(to);

export function assertTransition(from: BookingStatus, to: BookingStatus): void {
  if (!canTransition(from, to))
    throw new AppError('INVALID_TRANSITION', { detail: `A ${from} booking cannot become ${to}` });
}
