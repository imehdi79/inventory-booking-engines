import { Badge, Button, Group, Stack, Table, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { call } from '../lib/api';
import { dateTime, money } from '../lib/format';
import { Async, Empty, useAct, useItems, useWarehouses } from '../lib/queries';
import { useCan, useSession } from '../lib/session';

export function Component() {
  const me = useSession((s) => s.me);
  const canApprove = useCan('stock.adjust.approve');
  const items = useItems();
  const whs = useWarehouses();
  const q = useQuery({
    queryKey: ['adjustments', 'pending'],
    queryFn: () => call(ep.listAdjustments, { query: { status: 'pending_approval' } }),
  });
  const approve = useAct((id: string, key: string) =>
    call(ep.approveAdjustment, { params: { id }, body: {}, key }),
  );
  const reject = useAct((id: string, key: string) =>
    call(ep.rejectAdjustment, { params: { id }, body: {}, key }),
  );

  return (
    <Stack>
      <Title order={2}>Approvals</Title>
      <Async q={q}>
        {(rows) => {
          if (rows.length === 0) return <Empty>Nothing is waiting for approval.</Empty>;
          const hasValue = rows.some((a) => a.value !== undefined);
          return (
            <Table.ScrollContainer minWidth={640}>
              <Table striped>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Requested</Table.Th>
                    <Table.Th>Item</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th ta="right">Qty</Table.Th>
                    {hasValue ? <Table.Th ta="right">Value</Table.Th> : null}
                    <Table.Th>Reason</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((a) => (
                    <Table.Tr key={a.id}>
                      <Table.Td>{dateTime(a.requestedAt)}</Table.Td>
                      <Table.Td>
                        {items.data?.find((i) => i.id === a.itemId)?.sku ?? a.itemId.slice(0, 8)}
                      </Table.Td>
                      <Table.Td>
                        {whs.data?.find((w) => w.id === a.warehouseId)?.code ?? ''}
                      </Table.Td>
                      <Table.Td ta="right">{a.qty}</Table.Td>
                      {hasValue ? (
                        <Table.Td ta="right">{a.value ? money(a.value) : ''}</Table.Td>
                      ) : null}
                      <Table.Td>
                        {a.reason}{' '}
                        {a.requestedBy === me?.userId ? <Badge variant="light">yours</Badge> : null}
                      </Table.Td>
                      <Table.Td>
                        {canApprove ? (
                          <Group gap="xs" wrap="nowrap">
                            <Button
                              size="xs"
                              loading={approve.isRunning}
                              onClick={() => void approve.submit(a.id)}
                            >
                              Approve
                            </Button>
                            <Button
                              size="xs"
                              variant="default"
                              loading={reject.isRunning}
                              onClick={() => void reject.submit(a.id)}
                            >
                              Reject
                            </Button>
                          </Group>
                        ) : null}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          );
        }}
      </Async>
    </Stack>
  );
}
