import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-signature';
export const EVENT_ID_HEADER = 'x-event-id';

/** `sha256=<hex hmac of the raw body>`. */
export const sign = (rawBody: string | Buffer, secret: string): string =>
  'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');

/** Constant-time comparison. */
export function verifySignature(
  rawBody: string | Buffer,
  header: string | undefined,
  secret: string,
): boolean {
  if (!header) return false;
  const expected = Buffer.from(sign(rawBody, secret));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
