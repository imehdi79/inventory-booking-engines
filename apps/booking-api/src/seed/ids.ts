import { createHash } from 'node:crypto';

const NAMESPACE = '6f1c0f0e-5a53-4a54-9a50-0b0c0d0e0f10';

/** RFC 4122 version 5 (SHA-1) UUID: the same name always gives the same id, so tests and docs can cite ids. */
export function uuidv5(name: string, namespace: string = NAMESPACE): string {
  const ns = Buffer.from(namespace.replaceAll('-', ''), 'hex');
  const h = createHash('sha1').update(ns).update(name).digest();
  h[6] = ((h[6] ?? 0) & 0x0f) | 0x50;
  h[8] = ((h[8] ?? 0) & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const seedId = (name: string): string => uuidv5(name);

export const ORG = {
  larkspur: seedId('org:larkspur'),
  corvid: seedId('org:corvid'),
  bluefin: seedId('org:bluefin'),
  wanderlark: seedId('org:wanderlark'),
} as const;

export const USER = {
  hana: seedId('user:hana'),
  rafael: seedId('user:rafael'),
  fiona: seedId('user:fiona'),
  maya: seedId('user:maya'),
  alex: seedId('user:alex'),
  theo: seedId('user:theo'),
  olga: seedId('user:olga'),
} as const;

export const PROPERTY = {
  quay: seedId('property:LQ'),
  pines: seedId('property:LP'),
  corvid: seedId('property:CV'),
} as const;

export const CONTRACT = {
  bluefinQuay: seedId('contract:bluefin:LQ'),
  bluefinPines: seedId('contract:bluefin:LP'),
  wanderlarkQuay: seedId('contract:wanderlark:LQ'),
  wanderlarkCorvid: seedId('contract:wanderlark:CV'),
} as const;
