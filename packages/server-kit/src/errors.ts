import {
  Catch,
  type ArgumentsHost,
  type ExceptionFilter,
  type PipeTransform,
} from '@nestjs/common';
import { ERROR_CODES, type ErrorCode } from '@repo/contracts';
import type { z } from 'zod';

export interface AppErrorOptions {
  detail?: string;
  errors?: { path: string; message: string }[];
  /** Extra problem+json members, e.g. `{ reasons: ['CTA'] }`. */
  extensions?: Record<string, unknown>;
  cause?: unknown;
}

/** A business error. `status` comes from ERROR_CODES, so a code can't drift from its HTTP status. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly detail?: string;
  readonly errors?: { path: string; message: string }[];
  readonly extensions?: Record<string, unknown>;

  constructor(code: ErrorCode, opts: AppErrorOptions = {}) {
    super(
      opts.detail ?? ERROR_CODES[code].title,
      opts.cause === undefined ? undefined : { cause: opts.cause },
    );
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_CODES[code].status;
    if (opts.detail !== undefined) this.detail = opts.detail;
    if (opts.errors !== undefined) this.errors = opts.errors;
    if (opts.extensions !== undefined) this.extensions = opts.extensions;
  }
}

/** AppError | HttpException | ZodError | unknown -> problem+json (CONTRACT section 6). */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(_exception: unknown, _host: ArgumentsHost): void {
    throw new Error('not implemented');
  }
}

/** Validates one route argument against a Zod schema; failures become 400 VALIDATION_FAILED. */
export class ZodValidationPipe implements PipeTransform {
  constructor(protected readonly schema: z.ZodType) {}

  transform(_value: unknown): unknown {
    throw new Error('not implemented');
  }
}
