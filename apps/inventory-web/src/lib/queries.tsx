import type { ReactNode } from 'react';
import { Alert, Button, Center, Loader, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from './api';

export const useWarehouses = () =>
  useQuery({ queryKey: ['warehouses'], queryFn: () => call(ep.listWarehouses) });
export const useItems = () => useQuery({ queryKey: ['items'], queryFn: () => call(ep.listItems) });

/** Loading, error (with retry) and render-when-ready for a query. */
export function Async<T>({
  q,
  children,
}: {
  q: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (q.isPending)
    return (
      <Center p="xl">
        <Loader aria-label="Loading" />
      </Center>
    );
  if (q.isError)
    return (
      <Alert color="red" title="Could not load">
        <Stack gap="xs" align="flex-start">
          <Text size="sm">{q.error.message}</Text>
          <Button size="xs" variant="default" onClick={() => void q.refetch()}>
            Retry
          </Button>
        </Stack>
      </Alert>
    );
  return <>{children(q.data)}</>;
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <Text c="dimmed" ta="center" p="lg">
      {children}
    </Text>
  );
}

/**
 * One idempotency key per user action. After a network or 5xx failure the same key is reused
 * (safe retry); after a 4xx the next submit is a new action.
 */
export function useAct<V, R>(fn: (v: V, key: string) => Promise<R>, onOk?: (r: R) => void) {
  const qc = useQueryClient();
  const a = useIdempotentAction(fn);
  const submit = async (v: V): Promise<void> => {
    try {
      const retryable = a.key !== null && (a.error === null || a.error.status >= 500);
      const r = await (retryable ? a.retry() : a.run(v));
      await qc.invalidateQueries();
      onOk?.(r);
    } catch (e) {
      notifyProblem(e);
    }
  };
  return { submit, isRunning: a.isRunning };
}
