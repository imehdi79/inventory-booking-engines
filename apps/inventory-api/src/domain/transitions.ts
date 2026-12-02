import {
  ADJUSTMENT_TRANSITIONS,
  RESERVATION_TRANSITIONS,
  TRANSFER_TRANSITIONS,
  type AdjustmentStatus,
  type ReservationStatus,
  type TransferStatus,
} from '@repo/contracts';
import { AppError } from '@repo/server-kit';

type Registry<S extends string> = Readonly<Record<S, readonly S[]>>;

export function canTransition<S extends string>(registry: Registry<S>, from: S, to: S): boolean {
  return registry[from].includes(to);
}

/** Throws 409 INVALID_TRANSITION unless the registry allows `from -> to`. */
export function assertTransition<S extends string>(
  registry: Registry<S>,
  what: string,
  from: S,
  to: S,
): void {
  if (!canTransition(registry, from, to))
    throw new AppError('INVALID_TRANSITION', {
      detail: `${what} is ${from}; it cannot become ${to}`,
    });
}

export const assertReservationTransition = (from: ReservationStatus, to: ReservationStatus) =>
  assertTransition(RESERVATION_TRANSITIONS, 'Reservation', from, to);
export const assertTransferTransition = (from: TransferStatus, to: TransferStatus) =>
  assertTransition(TRANSFER_TRANSITIONS, 'Transfer', from, to);
export const assertAdjustmentTransition = (from: AdjustmentStatus, to: AdjustmentStatus) =>
  assertTransition(ADJUSTMENT_TRANSITIONS, 'Adjustment', from, to);
