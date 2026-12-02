import { z } from 'zod';
import { IsoDate, Uuid } from '../common/primitives.js';

// Own module: a `Pick` declaration shadows TypeScript's utility type for the rest of its file.

/** One lot taken by an issue (FEFO). `lotId` is null for items that are not lot-tracked. */
export const Pick = z
  .object({
    lotId: Uuid.nullable(),
    lotCode: z.string().nullable(),
    expiryDate: IsoDate.nullable(),
    qty: z.number().int().positive(),
  })
  .meta({ id: 'Pick' });
export type Pick = z.infer<typeof Pick>;

/** Alias that doesn't clash with TypeScript's `Pick<T, K>` in the importing file. */
export const LotPick = Pick;
export type LotPick = Pick;
