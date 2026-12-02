import { useState } from 'react';
import { Badge, Group, Select, Stack, Switch, Table, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { TryThisPanel } from '@repo/ui';
import { call } from '../lib/api';
import { money, unitCost } from '../lib/format';
import { Async, Empty, useWarehouses } from '../lib/queries';
import { TRY_STEPS } from '../lib/trySteps';

export function Component() {
  const [wh, setWh] = useState<string | null>(null);
  const [low, setLow] = useState(false);
  const whs = useWarehouses();
  const q = useQuery({
    queryKey: ['stock', wh, low],
    queryFn: () =>
      call(ep.listStock, {
        query: { warehouseId: wh ?? undefined, lowOnly: low ? 'true' : undefined },
      }),
  });

  return (
    <Stack>
      <Title order={2}>Stock</Title>
      <Group align="flex-end">
        <Select
          label="Warehouse"
          placeholder="All warehouses"
          clearable
          value={wh}
          onChange={setWh}
          data={(whs.data ?? []).map((w) => ({ value: w.id, label: `${w.code} ${w.name}` }))}
        />
        <Switch
          label="Low stock only"
          checked={low}
          onChange={(e) => setLow(e.currentTarget.checked)}
        />
      </Group>
      <Async q={q}>
        {(rows) => {
          // Restricted fields are absent for roles that may not see them: show the column only if present.
          const hasCost = rows.some((r) => r.avgCost !== undefined);
          const hasValue = rows.some((r) => r.value !== undefined);
          if (rows.length === 0) return <Empty>No stock rows match.</Empty>;
          return (
            <Table.ScrollContainer minWidth={640}>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Item</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th ta="right">On hand</Table.Th>
                    <Table.Th ta="right">Reserved</Table.Th>
                    <Table.Th ta="right">Available</Table.Th>
                    {hasCost ? <Table.Th ta="right">Avg cost</Table.Th> : null}
                    {hasValue ? <Table.Th ta="right">Value</Table.Th> : null}
                    <Table.Th>Status</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((r) => (
                    <Table.Tr key={`${r.itemId}-${r.warehouseId}`}>
                      <Table.Td>
                        <Link to={`/items/${r.itemId}`}>{r.sku}</Link>
                      </Table.Td>
                      <Table.Td>{r.itemName}</Table.Td>
                      <Table.Td>{r.warehouseCode}</Table.Td>
                      <Table.Td ta="right">{r.onHand}</Table.Td>
                      <Table.Td ta="right">{r.reserved}</Table.Td>
                      <Table.Td ta="right">{r.available}</Table.Td>
                      {hasCost ? (
                        <Table.Td ta="right">{r.avgCost ? unitCost(r.avgCost) : ''}</Table.Td>
                      ) : null}
                      {hasValue ? (
                        <Table.Td ta="right">{r.value ? money(r.value) : ''}</Table.Td>
                      ) : null}
                      <Table.Td>{r.low ? <Badge color="red">Low</Badge> : null}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          );
        }}
      </Async>
      <TryThisPanel storageKey="inventory.try-this" steps={TRY_STEPS} />
    </Stack>
  );
}
