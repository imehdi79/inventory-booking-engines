import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Anchor, Button, Group, Select, Stack, Table, Title } from '@mantine/core';
import { Link } from 'react-router';
import { BookingStatus } from '@repo/contracts';
import { call } from '../lib/api';
import { Empty, ErrorBox, Loading, NoPermission } from '../components/States';
import { StatusBadge } from '../components/StatusBadge';
import { fmtMoney, moneyOf, presentKeys, TOTAL_KEYS } from '../lib/format';
import { useCan } from '../lib/session';

export function Component() {
  const can = useCan();
  const [status, setStatus] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['bookings', status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call('listBookings', {
        query: { status: status ?? undefined, cursor: pageParam, limit: 20 },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: can('booking.read'),
  });
  if (!can('booking.read')) return <NoPermission />;

  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  const money = presentKeys(rows, TOTAL_KEYS);
  const showAgency = rows.some((r) => r.agencyName !== undefined);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Bookings</Title>
        <Select
          aria-label="Filter by status"
          placeholder="All statuses"
          clearable
          data={BookingStatus.options}
          value={status}
          onChange={setStatus}
        />
      </Group>
      {q.isPending ? <Loading /> : null}
      {q.isError ? <ErrorBox error={q.error} /> : null}
      {q.data && rows.length === 0 ? <Empty>No bookings yet.</Empty> : null}
      {rows.length > 0 ? (
        <Table.ScrollContainer minWidth={700}>
          <Table aria-label="Bookings">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Ref</Table.Th>
                <Table.Th>Property</Table.Th>
                {showAgency ? <Table.Th>Agency</Table.Th> : null}
                <Table.Th>Guest</Table.Th>
                <Table.Th>Stay</Table.Th>
                <Table.Th>Rooms</Table.Th>
                <Table.Th>Status</Table.Th>
                {money.map(([k, l]) => (
                  <Table.Th key={k}>{l}</Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((b) => (
                <Table.Tr key={b.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/bookings/${b.id}`}>
                      {b.ref}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{b.propertyName}</Table.Td>
                  {showAgency ? <Table.Td>{b.agencyName}</Table.Td> : null}
                  <Table.Td>{b.guestName}</Table.Td>
                  <Table.Td>
                    {b.checkIn} to {b.checkOut}
                  </Table.Td>
                  <Table.Td>{b.rooms}</Table.Td>
                  <Table.Td>
                    <StatusBadge status={b.status} />
                  </Table.Td>
                  {money.map(([k]) => (
                    <Table.Td key={k}>{fmtMoney(moneyOf(b, k))}</Table.Td>
                  ))}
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
