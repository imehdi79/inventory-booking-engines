import { applyDecorators, Body, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { EndpointDef } from '@repo/contracts';
import { ZodValidationPipe } from '@repo/server-kit';
import { Can, Serialize, WritePolicy, type ScopeSource } from '@repo/tenancy';
import type { z } from 'zod';

/**
 * Route, status, permission + scope and serializer for one registry entry (CONTRACT 4.7), so a controller
 * can't drift from `inventoryEndpoints`. `serialize` is the response resource, or null when nothing is restricted.
 */
export function Endpoint(
  ep: EndpointDef,
  opts: { serialize: string | null; writePolicy?: string },
): MethodDecorator {
  const route = ep.method === 'GET' ? Get : Post;
  return applyDecorators(
    route(ep.path),
    HttpCode(ep.successStatus),
    Can(
      ep.permission,
      ep.scope ? { scope: ep.scope.type, from: ep.scope.from as ScopeSource } : undefined,
    ),
    Serialize(opts.serialize),
    ...(opts.writePolicy ? [WritePolicy(opts.writePolicy)] : []),
  );
}

function pipe(schema: z.ZodType | undefined, part: string): ZodValidationPipe {
  if (!schema) throw new Error(`endpoint has no ${part} schema`);
  return new ZodValidationPipe(schema);
}

/** Validated request parts, using the registry's schemas. */
export const BodyOf = (ep: EndpointDef): ParameterDecorator => Body(pipe(ep.body, 'body'));
export const QueryOf = (ep: EndpointDef): ParameterDecorator => Query(pipe(ep.query, 'query'));
export const ParamsOf = (ep: EndpointDef): ParameterDecorator => Param(pipe(ep.params, 'params'));
