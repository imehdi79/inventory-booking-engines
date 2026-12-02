import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { call } from '../lib/api';
import { dateTime, money, unitCost } from '../lib/format';
import { Async, Empty, useAct, useWarehouses } from '../lib/queries';
import { useCan } from '../lib/session';

export function Component() {
  const { itemId = '' } = useParams();
  const whs = useWarehouses();
  const code = (id: string) => whs.data?.find((w) => w.id === id)?.code ?? id.slice(0, 8);
  const detail = useQuery({
    queryKey: ['item', itemId],
    queryFn: () => call(ep.getItem, { params: { itemId } }),
  });
  const ledger = useInfiniteQuery({
    queryKey: ['ledger', itemId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call(ep.listLedger, { params: { itemId }, query: { cursor: pageParam, limit: 50 } }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const canReserve = useCan('stock.reserve');

  const fulfil = useAct((id: string, key: string) =>
    call(ep.fulfilReservation, { params: { id }, body: {}, key }),
  );
  const release = useAct((id: string, key: string) =>
    call(ep.releaseReservation, { params: { id }, body: {}, key }),
  );

  return (
    <Stack>
      <Async q={detail}>
        {(d) => {
          const hasLotValue = d.lots.some((l) => l.value !== undefined);
          return (
            <>
              <Group justify="space-between">
                <Title order={2}>
                  {d.item.sku}{' '}
                  <Text span c="dimmed" fz="lg">
                    {d.item.name}
                  </Text>
                </Title>
                <Group gap="xs">
                  <Badge variant="light">{d.item.unit}</Badge>
                  {d.item.lotTracked ? <Badge variant="light">lot tracked</Badge> : null}
                  {d.item.avgCost !== undefined ? (
                    <Badge variant="light">avg cost {unitCost(d.item.avgCost)}</Badge>
                  ) : null}
                </Group>
              </Group>

              <Title order={3}>Lots</Title>
              {d.lots.length === 0 ? (
                <Empty>
                  {d.item.lotTracked ? 'No lots in stock.' : 'This item is not lot tracked.'}
                </Empty>
              ) : (
                <Table.ScrollContainer minWidth={420}>
                  <Table>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Lot</Table.Th>
                        <Table.Th>Warehouse</Table.Th>
                        <Table.Th>Expiry</Table.Th>
                        <Table.Th ta="right">On hand</Table.Th>
                        {hasLotValue ? <Table.Th ta="right">Value</Table.Th> : null}
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {d.lots.map((l) => (
                        <Table.Tr key={l.lotId}>
                          <Table.Td>{l.code}</Table.Td>
                          <Table.Td>{code(l.warehouseId)}</Table.Td>
                          <Table.Td>{l.expiryDate}</Table.Td>
                          <Table.Td ta="right">{l.onHand}</Table.Td>
                          {hasLotValue ? (
                            <Table.Td ta="right">{l.value ? money(l.value) : ''}</Table.Td>
                          ) : null}
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}

              <Title order={3}>Reservations</Title>
              {d.reservations.length === 0 ? (
                <Empty>No reservations.</Empty>
              ) : (
                <Table.ScrollContainer minWidth={480}>
                  <Table>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Sales order</Table.Th>
                        <Table.Th>Warehouse</Table.Th>
                        <Table.Th ta="right">Qty</Table.Th>
                        <Table.Th>Status</Table.Th>
                        <Table.Th />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {d.reservations.map((r) => (
                        <Table.Tr key={r.id}>
                          <Table.Td>{r.salesOrderRef}</Table.Td>
                          <Table.Td>{code(r.warehouseId)}</Table.Td>
                          <Table.Td ta="right">{r.qty}</Table.Td>
                          <Table.Td>
                            <Badge variant="light">{r.status}</Badge>
                          </Table.Td>
                          <Table.Td>
                            {canReserve && r.status === 'active' ? (
                              <Group gap="xs" wrap="nowrap">
                                <Button
                                  size="xs"
                                  loading={fulfil.isRunning}
                                  onClick={() => void fulfil.submit(r.id)}
                                >
                                  Fulfil
                                </Button>
                                <Button
                                  size="xs"
                                  variant="default"
                                  loading={release.isRunning}
                                  onClick={() => void release.submit(r.id)}
                                >
                                  Release
                                </Button>
                              </Group>
                            ) : null}
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
              {canReserve ? <ReserveForm itemId={itemId} /> : null}
            </>
          );
        }}
      </Async>

      <Title order={3}>Ledger</Title>
      <Async q={ledger}>
        {(data) => {
          const rows = data.pages.flatMap((p) => p.items);
          if (rows.length === 0) return <Empty>No movements yet.</Empty>;
          const hasCost = rows.some((r) => r.unitCost !== undefined);
          const hasValue = rows.some((r) => r.value !== undefined);
          return (
            <Stack>
              <Table.ScrollContainer minWidth={640}>
                <Table striped>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>When</Table.Th>
                      <Table.Th>Type</Table.Th>
                      <Table.Th>Warehouse</Table.Th>
                      <Table.Th ta="right">Qty</Table.Th>
                      <Table.Th ta="right">Balance</Table.Th>
                      {hasCost ? <Table.Th ta="right">Unit cost</Table.Th> : null}
                      {hasValue ? <Table.Th ta="right">Value</Table.Th> : null}
                      <Table.Th>Note</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {rows.map((m) => (
                      <Table.Tr key={m.id}>
                        <Table.Td>{dateTime(m.createdAt)}</Table.Td>
                        <Table.Td>{m.type}</Table.Td>
                        <Table.Td>{code(m.warehouseId)}</Table.Td>
                        <Table.Td ta="right">{m.qty > 0 ? `+${m.qty}` : m.qty}</Table.Td>
                        <Table.Td ta="right">{m.runningBalance}</Table.Td>
                        {hasCost ? (
                          <Table.Td ta="right">{m.unitCost ? unitCost(m.unitCost) : ''}</Table.Td>
                        ) : null}
                        {hasValue ? (
                          <Table.Td ta="right">{m.value ? money(m.value) : ''}</Table.Td>
                        ) : null}
                        <Table.Td>{m.note}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
              {ledger.hasNextPage ? (
                <Button
                  variant="default"
                  loading={ledger.isFetchingNextPage}
                  onClick={() => void ledger.fetchNextPage()}
                >
                  Load more
                </Button>
              ) : null}
            </Stack>
          );
        }}
      </Async>
    </Stack>
  );
}

function ReserveForm({ itemId }: { itemId: string }) {
  const whs = useWarehouses();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(1);
  const [ref, setRef] = useState('');
  const act = useAct((v: { warehouseId: string; qty: number; ref: string }, key: string) =>
    call(ep.reserve, {
      body: { itemId, warehouseId: v.warehouseId, qty: v.qty, salesOrderRef: v.ref },
      key,
    }),
  );
  const ready = warehouseId !== null && Number(qty) > 0 && ref.trim() !== '';
  return (
    <Card withBorder>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void act.submit({ warehouseId, qty: Number(qty), ref: ref.trim() });
        }}
      >
        <Group align="flex-end">
          <Select
            label="Warehouse"
            value={warehouseId}
            onChange={setWarehouseId}
            data={(whs.data ?? []).map((w) => ({ value: w.id, label: w.code }))}
          />
          <NumberInput
            label="Qty"
            min={1}
            allowDecimal={false}
            value={qty}
            onChange={setQty}
            w={100}
          />
          <TextInput
            label="Sales order"
            value={ref}
            onChange={(e) => setRef(e.currentTarget.value)}
          />
          <Button type="submit" disabled={!ready} loading={act.isRunning}>
            Reserve
          </Button>
        </Group>
      </form>
    </Card>
  );
}
