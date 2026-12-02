import { AppError } from '@repo/server-kit';

/** Opaque base64url cursor. */
export const encodeCursor = (v: object): string =>
  Buffer.from(JSON.stringify(v)).toString('base64url');

export function decodeCursor<T>(cursor: string): T {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as T;
  } catch {
    throw new AppError('VALIDATION_FAILED', {
      errors: [{ path: 'cursor', message: 'Invalid cursor' }],
    });
  }
}
