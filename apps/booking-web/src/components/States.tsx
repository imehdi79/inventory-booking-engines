import { Alert, Center, Loader, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ApiError } from '@repo/ui';

export function Loading() {
  return (
    <Center p="xl" role="status" aria-label="Loading">
      <Loader size="sm" />
    </Center>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  const msg =
    error instanceof ApiError
      ? `${error.problem.detail ?? error.message} (${error.code})`
      : error instanceof Error
        ? error.message
        : 'Something went wrong';
  return (
    <Alert color="red" title="Could not load" role="alert">
      {msg}
    </Alert>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <Text c="dimmed" ta="center" p="lg">
      {children}
    </Text>
  );
}

export function NoPermission() {
  return (
    <Alert color="yellow" title="Not available">
      Your role does not include this screen.
    </Alert>
  );
}
