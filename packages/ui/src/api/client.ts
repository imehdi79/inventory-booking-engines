import { ProblemDetailsSchema, type ProblemDetails } from '@repo/contracts';
import type { ZodType } from 'zod';

export class ApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
    this.status = problem.status;
    this.problem = problem;
  }

  get code(): string {
    return this.problem.code;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null;
  onUnauthorized?: () => void;
}

export interface RequestOptions<T> {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  schema?: ZodType<T>;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface ApiClient {
  get<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  post<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  put<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  patch<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  delete<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

function fallbackProblem(res: Response, text: string): ProblemDetails {
  return {
    type: 'about:blank',
    title: res.statusText || 'Request failed',
    status: res.status,
    detail: text.slice(0, 300) || undefined,
    code: res.status >= 500 ? 'INTERNAL_ERROR' : 'UNKNOWN_ERROR',
  };
}

async function toApiError(res: Response): Promise<ApiError> {
  const text = await res.text();
  try {
    const parsed = ProblemDetailsSchema.safeParse(JSON.parse(text));
    if (parsed.success) return new ApiError(parsed.data);
  } catch {
    // not JSON: fall through to the fallback problem
  }
  return new ApiError(fallbackProblem(res, text));
}

export function createApiClient(opts: ApiClientOptions): ApiClient {
  async function request<T>(method: string, path: string, o: RequestOptions<T> = {}): Promise<T> {
    const url = new URL(path, opts.baseUrl);
    for (const [k, v] of Object.entries(o.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;

    const res = await fetch(url, {
      method,
      headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: o.signal,
    });

    if (!res.ok) {
      if (res.status === 401) opts.onUnauthorized?.();
      throw await toApiError(res);
    }
    if (res.status === 204) return undefined as T;
    const data: unknown = await res.json();
    return o.schema ? o.schema.parse(data) : (data as T);
  }

  return {
    get: (p, o) => request('GET', p, o),
    post: (p, o) => request('POST', p, o),
    put: (p, o) => request('PUT', p, o),
    patch: (p, o) => request('PATCH', p, o),
    delete: (p, o) => request('DELETE', p, o),
  };
}
