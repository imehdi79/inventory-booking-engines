import { createHash } from 'node:crypto';

const NAMESPACE = '6f1c1d0e-3b7a-4c52-9d41-0a5e7c2b9f10';

/** Deterministic UUID (v5 layout) from a name, so seed ids are stable across resets and usable in tests. */
export function uid(name: string): string {
  const hash = createHash('sha1')
    .update(Buffer.from(NAMESPACE.replaceAll('-', ''), 'hex'))
    .update(name)
    .digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const h = hash.subarray(0, 16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
