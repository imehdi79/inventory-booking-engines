import { z } from 'zod';

export const FieldError = z
  .object({ path: z.string(), message: z.string() })
  .meta({ id: 'FieldError' });
export type FieldError = z.infer<typeof FieldError>;

/** RFC 9457 problem+json. `reasons` is the extension member of RESTRICTION_VIOLATED. */
export const ProblemDetails = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    code: z.string(),
    instance: z.string().optional(),
    errors: z.array(FieldError).optional(),
    reasons: z.array(z.string()).optional(),
  })
  .meta({ id: 'ProblemDetails' });
export type ProblemDetails = z.infer<typeof ProblemDetails>;

/** Name used by @repo/ui before the schemas were renamed. */
export const ProblemDetailsSchema = ProblemDetails;
