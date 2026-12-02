import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, Group, Select, Stack, Table, Text, Title } from '@mantine/core';
import { OutboxStatus } from '@repo/contracts';
import { call } from '../lib/api';
import { Empty, ErrorBox, Loading, NoPermission } from '../components/States';
import { StatusBadge } from '../components/StatusBadge';
import { fmtDateTime } from '../lib/format';
import { useCan } from '../lib/session';

export function Component() {
  const can = useCan();
  const [status, setStatus] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['channel-events', status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call('listChannelEvents', {
        query: { status: status ?? undefined, cursor: pageParam, limit: 25 },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: can('channel.read'),
    refetchInterval: 4000,
  });
  if (!can('channel.read')) return <NoPermission />;
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Channel sync</Title>
        <Select
          aria-label="Filter by status"
          placeholder="All statuses"
          clearable
          data={OutboxStatus.options}
          value={status}
          onChange={setStatus}
        />
      </Group>
      <Text size="sm" c="dimmed">
        Delivery is at least once. The mock channel fails about 20% of requests in demo mode, so
        retries show up as extra attempts. Refreshes every 4 seconds.
      </Text>
      {q.isPending ? <Loading /> : null}
      {q.isError ? <ErrorBox error={q.error} /> : null}
      {q.data && rows.length === 0 ? (
        <Empty>No events yet. Change some ARI or book a room.</Empty>
      ) : null}
      {rows.length > 0 ? (
        <Table.ScrollContainer minWidth={640}>
          <Table aria-label="Channel events">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Event</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Attempts</Table.Th>
                <Table.Th>Created</Table.Th>
                <Table.Th>Delivered</Table.Th>
                <Table.Th>Deliveries</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>{e.type}</Table.Td>
                  <Table.Td>
                    <StatusBadge status={e.status} />
                  </Table.Td>
                  <Table.Td>{e.attempts}</Table.Td>
                  <Table.Td>{fmtDateTime(e.createdAt)}</Table.Td>
                  <Table.Td>{fmtDateTime(e.deliveredAt)}</Table.Td>
                  <Table.Td>
                    <details>
                      <summary>{e.deliveries.length} attempt(s)</summary>
                      {e.deliveries.map((d) => (
                        <Text key={d.id} size="xs" c={d.error ? 'red' : undefined}>
                          #{d.attempt} {fmtDateTime(d.attemptedAt)} HTTP {d.httpStatus ?? '-'} ·{' '}
                          {d.durationMs} ms{d.error ? ` · ${d.error}` : ''}
                        </Text>
                      ))}
                      {e.lastError ? (
                        <Text size="xs" c="dimmed">
                          Last error: {e.lastError}
                        </Text>
                      ) : null}
                    </details>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      ) : null}
      {q.hasNextPage ? (
        <Button
          variant="default"
          loading={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          Load more
        </Button>
      ) : null}
    </Stack>
  );
}
