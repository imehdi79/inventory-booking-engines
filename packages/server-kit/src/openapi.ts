import type { INestApplication } from '@nestjs/common';
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { ERROR_CODES, ProblemDetails, type EndpointDef, type ErrorCode } from '@repo/contracts';
import type { Express, Request, Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';

/** Minimal OpenAPI 3.1 document shape (the generator library's type isn't part of this package's API). */
export interface OpenAPIObject {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, unknown>;
  components?: Record<string, unknown>;
}

const toOpenApiPath = (p: string): string => p.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
const problemContent = { 'application/problem+json': { schema: ProblemDetails } };

/** Builds the document from the contract endpoint registry; every error code becomes a problem+json response. */
export function buildOpenApiDocument(
  endpoints: Record<string, EndpointDef>,
  info: { title: string; version: string },
): OpenAPIObject {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  for (const [operationId, ep] of Object.entries(endpoints)) {
    const isPublic = ep.permission === 'public';
    const codes = new Set<ErrorCode>(ep.errors);
    if (!isPublic) codes.add('UNAUTHENTICATED');
    if (!isPublic && ep.permission !== 'authenticated') codes.add('FORBIDDEN');
    if (ep.body || ep.params || ep.query) codes.add('VALIDATION_FAILED');
    if (ep.idempotent) codes.add('IDEMPOTENCY_KEY_REQUIRED');

    const byStatus = new Map<number, ErrorCode[]>();
    for (const code of codes) {
      const status = ERROR_CODES[code].status;
      byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
    }
    const errorResponses = Object.fromEntries(
      [...byStatus].map(([status, list]) => [
        status,
        {
          description: list.map((c) => `${c}: ${ERROR_CODES[c].title}`).join('; '),
          content: problemContent,
        },
      ]),
    );

    registry.registerPath({
      method: ep.method.toLowerCase() as 'get' | 'post',
      path: toOpenApiPath(ep.path),
      operationId,
      summary: ep.summary,
      description: `Permission: \`${ep.permission}\`${ep.scope ? ` (scope ${ep.scope.type} from ${ep.scope.from})` : ''}.`,
      security: isPublic ? [] : [{ bearerAuth: [] }],
      request: {
        ...(ep.params && { params: ep.params as z.ZodObject }),
        ...(ep.query && { query: ep.query as z.ZodObject }),
        ...(ep.idempotent && {
          headers: z.object({
            'Idempotency-Key': z
              .string()
              .min(8)
              .max(128)
              .regex(/^[A-Za-z0-9_-]+$/)
              .meta({
                description: 'Required on state-changing POSTs; a retry with the same key replays.',
              }),
          }),
        }),
        ...(ep.body && { body: { content: { 'application/json': { schema: ep.body } } } }),
      },
      responses: {
        [ep.successStatus]: {
          description: 'Success',
          content: { 'application/json': { schema: ep.response } },
        },
        ...errorResponses,
      },
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info,
  }) as OpenAPIObject;
}

/** Serves Swagger UI at `/docs` and the JSON at `/docs/openapi.json`. */
export function mountDocs(app: INestApplication, doc: OpenAPIObject): void {
  const server = app.getHttpAdapter().getInstance() as Express;
  server.get('/docs/openapi.json', (_req: Request, res: Response) => {
    res.json(doc);
  });
  server.use('/docs', swaggerUi.serve, swaggerUi.setup(doc as unknown as Record<string, unknown>));
}
