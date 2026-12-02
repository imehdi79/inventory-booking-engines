import { Alert, Button, Stack, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { call } from '../lib/api';
import { dateTime } from '../lib/format';
import { Async } from '../lib/queries';

export function Component() {
  const q = useQuery({
    queryKey: ['integrity'],
    queryFn: () => call(ep.integrity),
    staleTime: 0,
    gcTime: 0,
  });
  return (
    <Stack>
      <Title order={2}>Integrity check</Title>
      <Text c="dimmed">
        Rebuilds every balance from the ledger and compares it with the stored projection.
      </Text>
      <Async q={q}>
        {(r) => (
          <>
            <Alert
              color={r.ok ? 'green' : 'red'}
              title={r.ok ? 'OK: balances match the ledger' : `${r.mismatches.length} mismatches`}
              role="status"
            >
              Checked {dateTime(r.checkedAt)}
            </Alert>
            {r.mismatches.length > 0 ? (
              <Table.ScrollContainer minWidth={480}>
                <Table>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Kind</Table.Th>
                      <Table.Th>Item</Table.Th>
                      <Table.Th ta="right">Expected</Table.Th>
                      <Table.Th ta="right">Actual</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {r.mismatches.map((m, i) => (
                      <Table.Tr key={i}>
                        <Table.Td>{m.kind}</Table.Td>
                        <Table.Td>{m.itemId.slice(0, 8)}</Table.Td>
                        <Table.Td ta="right">{m.expected}</Table.Td>
                        <Table.Td ta="right">{m.actual}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            ) : null}
          </>
        )}
      </Async>
      <div>
        <Button variant="default" loading={q.isFetching} onClick={() => void q.refetch()}>
          Run again
        </Button>
      </div>
    </Stack>
  );
}
