import { defineEndpoint, type EndpointDef } from '@repo/contracts';
import { z } from 'zod';

export const EndpointDefs: Record<string, EndpointDef> = {
  makeThing: defineEndpoint({
    method: 'POST',
    path: '/things/:id',
    params: z.object({ id: z.uuid() }),
    body: z.object({ qty: z.number().int() }).meta({ id: 'MakeThing' }),
    response: z.object({ id: z.uuid() }).meta({ id: 'Thing' }),
    successStatus: 201,
    permission: 'thing.write',
    idempotent: true,
    errors: ['INVALID_TRANSITION'],
    summary: 'Make a thing',
  }),
};
