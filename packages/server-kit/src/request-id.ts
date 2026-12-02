import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `x-request-id` if it is a UUID, else a new one. Cached on `req.id` and echoed in the response header. */
export function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const holder = req as IncomingMessage & { id?: unknown };
  if (typeof holder.id === 'string') return holder.id;
  const header = req.headers['x-request-id'];
  const id = typeof header === 'string' && UUID_RE.test(header) ? header : randomUUID();
  holder.id = id;
  res.setHeader('x-request-id', id);
  return id;
}
