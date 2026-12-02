import { describe, expect, it } from 'vitest';
import { ProblemDetailsSchema } from './index.js';

describe('ProblemDetailsSchema', () => {
  it('parses a minimal problem', () => {
    const p = ProblemDetailsSchema.parse({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(p.code).toBe('FORBIDDEN');
  });
});
