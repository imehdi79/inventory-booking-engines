import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
  type PipeTransform,
} from '@nestjs/common';
import { ERROR_CODES, problemTypeUri, type ErrorCode } from '@repo/contracts';
import type { Request, Response } from 'express';
import { ZodError, type z } from 'zod';
import { getLogContext } from './log-context.js';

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

/** A stored 4xx problem body, thrown on an idempotent replay; ProblemFilter writes it back unchanged. */
export class StoredProblemError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super('Replayed problem');
    this.name = 'StoredProblemError';
  }
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code: ErrorCode;
  instance: string;
  errors?: { path: string; message: string }[];
  [extension: string]: unknown;
}

interface Parts {
  code: ErrorCode;
  status?: number;
  detail?: string;
  errors?: { path: string; message: string }[];
  extensions?: Record<string, unknown>;
}

const fieldErrors = (e: ZodError): { path: string; message: string }[] =>
  e.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));

const STATUS_TO_CODE: Readonly<Record<number, ErrorCode>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
};
const codeForStatus = (status: number): ErrorCode =>
  STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL' : 'VALIDATION_FAILED');

function httpExceptionMessage(e: HttpException): string | undefined {
  const r = e.getResponse();
  if (typeof r === 'string') return r;
  const m = (r as { message?: unknown }).message;
  if (Array.isArray(m)) return m.map(String).join('; ');
  return typeof m === 'string' ? m : undefined;
}

const hasHttpStatus = (e: unknown): e is { status: number; message?: string } =>
  typeof e === 'object' &&
  e !== null &&
  typeof (e as { status?: unknown }).status === 'number' &&
  (e as { status: number }).status >= 400 &&
  (e as { status: number }).status < 600;

/** Ordered converters, first match wins (a registry, not an if ladder). */
const CONVERTERS: readonly { match: (e: unknown) => boolean; build: (e: never) => Parts }[] = [
  {
    match: (e) => e instanceof AppError,
    build: (e: AppError) => ({
      code: e.code,
      ...(e.detail !== undefined && { detail: e.detail }),
      ...(e.errors && { errors: e.errors }),
      ...(e.extensions && { extensions: e.extensions }),
    }),
  },
  {
    match: (e) => e instanceof ZodError,
    build: (e: ZodError) => ({ code: 'VALIDATION_FAILED', errors: fieldErrors(e) }),
  },
  {
    match: (e) => e instanceof HttpException,
    build: (e: HttpException) => {
      const status = e.getStatus();
      const detail = status < 500 ? httpExceptionMessage(e) : undefined;
      return { code: codeForStatus(status), status, ...(detail && { detail }) };
    },
  },
  {
    // http-errors from body-parser (malformed JSON, payload too large).
    match: (e) => hasHttpStatus(e),
    build: (e: { status: number; message?: string }) => ({
      code: codeForStatus(e.status),
      status: e.status,
      ...(e.status < 500 && e.message && { detail: e.message }),
    }),
  },
];

/** Maps any thrown value to an RFC 9457 problem body. Stack traces only when `dev`. */
export function toProblem(
  err: unknown,
  instance: string,
  opts: { dev?: boolean } = {},
): ProblemBody {
  const conv = CONVERTERS.find((c) => c.match(err));
  const parts: Parts = conv ? conv.build(err as never) : { code: 'INTERNAL' };
  const status = parts.status ?? ERROR_CODES[parts.code].status;
  return {
    ...parts.extensions,
    type: problemTypeUri(parts.code),
    title: ERROR_CODES[parts.code].title,
    status,
    ...(parts.detail !== undefined && { detail: parts.detail }),
    code: parts.code,
    instance,
    ...(parts.errors && { errors: parts.errors }),
    ...(opts.dev && status >= 500 && err instanceof Error && { stack: err.stack }),
  };
}

/** AppError | HttpException | ZodError | unknown -> problem+json (CONTRACT section 6). */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const instance = (req.originalUrl ?? req.url).split('?')[0] ?? '';

    if (exception instanceof StoredProblemError) {
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(exception.status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(exception.body));
      return;
    }

    const problem = toProblem(exception, instance, { dev: process.env.NODE_ENV === 'development' });
    const ctx = getLogContext();
    const requestId = ctx.requestId ?? (req as Request & { id?: string }).id;
    if (problem.status >= 500) {
      const line = `${req.method} ${instance} -> ${problem.status} ${problem.code} requestId=${requestId ?? '-'}`;
      // Expected AppErrors (504 PAYMENT_TIMEOUT, 503 CONCURRENCY_CONFLICT) need no stack.
      if (exception instanceof AppError) this.logger.warn(line);
      else
        this.logger.error(line, exception instanceof Error ? exception.stack : String(exception));
    }
    res.status(problem.status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(problem));
  }
}

/** Validates one route argument against a Zod schema; failures become 400 VALIDATION_FAILED. */
export class ZodValidationPipe implements PipeTransform {
  constructor(protected readonly schema: z.ZodType) {}

  transform(value: unknown): unknown {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppError('VALIDATION_FAILED', { errors: fieldErrors(result.error) });
    }
    return result.data;
  }
}
