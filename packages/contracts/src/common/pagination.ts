import { z } from 'zod';

export const CURSOR_DEFAULT_LIMIT = 50;
export const CURSOR_MAX_LIMIT = 200;

/** Query for every cursor-paginated list. `cursor` is an opaque base64url string. */
export const CursorQuery = z
  .object({
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(CURSOR_MAX_LIMIT).default(CURSOR_DEFAULT_LIMIT),
  })
  .meta({ id: 'CursorQuery' });
export type CursorQuery = z.infer<typeof CursorQuery>;

/** Response envelope for cursor lists. Pass `name` so the OpenAPI component has a stable id. */
export function page<T extends z.ZodType>(item: T, name?: string) {
  const schema = z.object({ items: z.array(item), nextCursor: z.string().nullable() });
  return name ? schema.meta({ id: name }) : schema;
}
export type Page<T> = { items: T[]; nextCursor: string | null };
