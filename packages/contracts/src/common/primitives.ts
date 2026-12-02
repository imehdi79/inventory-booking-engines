import { z } from 'zod';

export const Uuid = z.guid().meta({ id: 'Uuid' });
export type Uuid = z.infer<typeof Uuid>;

/** `YYYY-MM-DD`, a real calendar date. */
export const IsoDate = z.iso.date().meta({ id: 'IsoDate' });
export type IsoDate = z.infer<typeof IsoDate>;

/** ISO 8601 instant in UTC, e.g. `2026-12-02T10:00:00.000Z`. */
export const IsoDateTime = z.iso.datetime().meta({ id: 'IsoDateTime' });
export type IsoDateTime = z.infer<typeof IsoDateTime>;

export const CurrencyCode = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .meta({ id: 'CurrencyCode' });
export type CurrencyCode = z.infer<typeof CurrencyCode>;

/** Integer minor units plus an ISO currency. Never a float. */
export const Money = z
  .object({ amountMinor: z.number().int(), currency: CurrencyCode })
  .meta({ id: 'Money' });
export type Money = z.infer<typeof Money>;

/** Decimal as a string (NUMERIC columns), e.g. `"125.500000"`. */
export const DecimalString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/)
  .meta({ id: 'DecimalString' });
export type DecimalString = z.infer<typeof DecimalString>;

/** Body of commands that take no input (`POST /x/:id/cancel`). */
export const EmptyRequest = z.object({}).meta({ id: 'EmptyRequest' });
export type EmptyRequest = z.infer<typeof EmptyRequest>;

export const Health = z
  .object({
    status: z.enum(['ok', 'error']),
    checks: z.record(z.string(), z.enum(['up', 'down'])).optional(),
  })
  .meta({ id: 'Health' });
export type Health = z.infer<typeof Health>;

export const RaceAttempt = z
  .object({
    n: z.number().int(),
    ok: z.boolean(),
    code: z.string().optional(),
    latencyMs: z.number(),
  })
  .meta({ id: 'RaceAttempt' });
export type RaceAttempt = z.infer<typeof RaceAttempt>;

/** Result of `POST /demo/race` in both apps. `expected = min(attempts, capacity)`. */
export const RaceResult = z
  .object({
    attempts: z.array(RaceAttempt),
    succeeded: z.number().int(),
    expected: z.number().int(),
  })
  .meta({ id: 'RaceResult' });
export type RaceResult = z.infer<typeof RaceResult>;
