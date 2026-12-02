import { useCallback, useRef, useState } from 'react';
import { ApiError, newIdempotencyKey } from './client.js';

export function useIdempotentAction<TVars, TResult>(
  fn: (vars: TVars, idempotencyKey: string) => Promise<TResult>,
): {
  run: (vars: TVars) => Promise<TResult>;
  retry: () => Promise<TResult>;
  reset: () => void;
  key: string | null;
  isRunning: boolean;
  error: ApiError | null;
} {
  const attempt = useRef<{ key: string; vars: TVars } | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const execute = useCallback(
    async (a: { key: string; vars: TVars }): Promise<TResult> => {
      setIsRunning(true);
      setError(null);
      try {
        const result = await fn(a.vars, a.key);
        attempt.current = null; // success: the next action gets a fresh key
        setKey(null);
        return result;
      } catch (e) {
        if (e instanceof ApiError) setError(e);
        throw e;
      } finally {
        setIsRunning(false);
      }
    },
    [fn],
  );

  const run = useCallback(
    (vars: TVars) => {
      const a = { key: newIdempotencyKey(), vars };
      attempt.current = a;
      setKey(a.key);
      return execute(a);
    },
    [execute],
  );

  const retry = useCallback(() => {
    if (!attempt.current) return Promise.reject(new Error('Nothing to retry'));
    return execute(attempt.current);
  }, [execute]);

  const reset = useCallback(() => {
    attempt.current = null;
    setKey(null);
    setError(null);
  }, []);

  return { run, retry, reset, key, isRunning, error };
}
