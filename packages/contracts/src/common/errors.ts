import { z } from 'zod';

interface ErrorCodeDef {
  status: number;
  title: string;
  description: string;
}

/** Stable error codes. `docs/errors.md` is generated from this map (scripts/gen-errors-doc.mjs). */
export const ERROR_CODES = {
  VALIDATION_FAILED: {
    status: 400,
    title: 'Validation failed',
    description:
      'The request body, query or path parameters did not match the schema. The errors member lists each failing field.',
  },
  IDEMPOTENCY_KEY_REQUIRED: {
    status: 400,
    title: 'Idempotency-Key required',
    description:
      'State-changing POST requests need an Idempotency-Key header of 8 to 128 characters from [A-Za-z0-9_-].',
  },
  UNAUTHENTICATED: {
    status: 401,
    title: 'Authentication required',
    description:
      'The Authorization header is missing, malformed, expired or signed by someone else.',
  },
  INVALID_CREDENTIALS: {
    status: 401,
    title: 'Invalid credentials',
    description: 'The email and password pair does not match a user.',
  },
  FORBIDDEN: {
    status: 403,
    title: 'Forbidden',
    description:
      'The caller has no role that grants the required permission (in the required scope).',
  },
  FIELD_NOT_WRITABLE: {
    status: 403,
    title: 'Field not writable',
    description:
      'The body contains a field that none of the caller roles may write. The errors member lists the fields.',
  },
  NOT_FOUND: {
    status: 404,
    title: 'Not found',
    description: 'The resource does not exist or is hidden from the caller by row-level security.',
  },
  INVALID_TRANSITION: {
    status: 409,
    title: 'Invalid state transition',
    description: 'The resource is in a state that does not allow this command.',
  },
  REQUEST_IN_PROGRESS: {
    status: 409,
    title: 'Request in progress',
    description:
      'Another request with the same Idempotency-Key is still running. Retry shortly with the same key.',
  },
  IDEMPOTENCY_KEY_REUSED: {
    status: 422,
    title: 'Idempotency-Key reused',
    description:
      'The key was already used with a different request (method, path, user or body). Use a new key.',
  },
  CONCURRENCY_CONFLICT: {
    status: 503,
    title: 'Concurrency conflict',
    description:
      'The transaction hit a serialization failure or deadlock on every retry. The request can be retried.',
  },
  INTERNAL: {
    status: 500,
    title: 'Internal error',
    description:
      'Unexpected server error. The request id in the response header identifies the log entry.',
  },
  INSUFFICIENT_STOCK: {
    status: 409,
    title: 'Insufficient stock',
    description: 'Not enough available (unreserved, unexpired) stock for the requested quantity.',
  },
  LOT_REQUIRED: {
    status: 422,
    title: 'Lot required',
    description: 'The item is lot-tracked, so the request needs a lot (code and expiry date).',
  },
  LOT_NOT_ALLOWED: {
    status: 422,
    title: 'Lot not allowed',
    description: 'The item is not lot-tracked, so the request must not carry a lot.',
  },
  LOT_EXPIRED: {
    status: 422,
    title: 'Lot expired',
    description: 'The lot expiry date is in the past, so it cannot be received.',
  },
  APPROVER_SAME_AS_REQUESTER: {
    status: 409,
    title: 'Approver is the requester',
    description:
      'Maker-checker: an adjustment cannot be approved or rejected by the user who requested it.',
  },
  NO_AVAILABILITY: {
    status: 409,
    title: 'No availability',
    description:
      'At least one night of the stay has fewer rooms left than requested for this caller.',
  },
  RESTRICTION_VIOLATED: {
    status: 409,
    title: 'Restriction violated',
    description:
      'The stay breaks a rate restriction (stop-sell, CTA, CTD or minimum length of stay). The reasons member lists them.',
  },
  HOLD_EXPIRED: {
    status: 409,
    title: 'Hold expired',
    description: 'The hold ran out before it was confirmed. Make a new hold.',
  },
  CAPACITY_BELOW_USAGE: {
    status: 409,
    title: 'Capacity below usage',
    description: 'The new capacity or allotment is lower than the rooms already held or sold.',
  },
  DERIVED_RATE_PLAN_READ_ONLY: {
    status: 422,
    title: 'Derived rate plan is read-only',
    description:
      'Prices and restrictions are stored on the base rate plan only. A derived plan inherits them.',
  },
  PAYMENT_DECLINED: {
    status: 402,
    title: 'Payment declined',
    description:
      'The payment provider declined the charge. Nothing was stored; the hold stays active until it expires.',
  },
  PAYMENT_TIMEOUT: {
    status: 504,
    title: 'Payment timeout',
    description:
      'The payment provider timed out. The charge may have gone through; retry with the same Idempotency-Key and the booking is charged once.',
  },
} as const satisfies Record<string, ErrorCodeDef>;

export type ErrorCode = keyof typeof ERROR_CODES;

export const ERROR_CODE_LIST = Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]];
export const ErrorCodeSchema = z.enum(ERROR_CODE_LIST).meta({ id: 'ErrorCode' });

export function problemTypeUri(code: ErrorCode): string {
  return `https://github.com/imehdi79/resume_projects/blob/main/docs/errors.md#${code.toLowerCase()}`;
}
