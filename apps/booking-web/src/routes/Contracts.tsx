import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Group, NumberInput, Select, Stack, Table, Text, Title } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { addDays, localDate, type Contract } from '@repo/contracts';
import { notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from '../lib/api';
import { Empty, ErrorBox, Loading, NoPermission } from '../components/States';
import { useCan, useSession } from '../lib/session';

const SPAN = 14;

export function Component() {
  const can = useCan();
  const agency = useSession((s) => s.user?.orgKind === 'agency');
  const contracts = useQuery({
    queryKey: ['contracts'],
    queryFn: () => call('listContracts'),
    enabled: can('contract.read'),
  });
  const [contractId, setContractId] = useState<string | null>(null);

  if (!can('contract.read')) return <NoPermission />;
  const rows = contracts.data ?? [];
  const current = rows.find((c) => c.id === contractId) ?? null;

  return (
    <Stack>
      <Title order={2}>{agency ? 'My allotments and usage' : 'Contracts and allotments'}</Title>
      {contracts.isPending ? <Loading /> : null}
      {contracts.isError ? <ErrorBox error={contracts.error} /> : null}
      {contracts.data && rows.length === 0 ? <Empty>No contracts.</Empty> : null}
      {rows.length > 0 ? (
        <Table.ScrollContainer minWidth={500}>
          <Table aria-label="Contracts">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{agency ? 'Property' : 'Agency'}</Table.Th>
                {rows.some((c) => c.discountBps !== undefined) ? (
                  <Table.Th>Discount</Table.Th>
                ) : null}
                <Table.Th>Free sale</Table.Th>
                <Table.Th>Release (days)</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((c) => (
                <Table.Tr
                  key={c.id}
                  bg={c.id === contractId ? 'var(--mantine-color-indigo-light)' : undefined}
                >
                  <Table.Td>{agency ? c.propertyName : c.agencyName}</Table.Td>
                  {rows.some((x) => x.discountBps !== undefined) ? (
                    <Table.Td>
                      {c.discountBps === undefined ? '' : `${c.discountBps / 100} %`}
                    </Table.Td>
                  ) : null}
                  <Table.Td>{c.allowsFreeSale ? 'yes' : 'no'}</Table.Td>
                  <Table.Td>{c.releaseDays}</Table.Td>
                  <Table.Td>
                    <Button variant="default" onClick={() => setContractId(c.id)}>
                      {can('allotment.read') ? 'Allotments' : 'Open'}
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      ) : null}
      {current && can('allotment.read') ? <Allotments key={current.id} contract={current} /> : null}
    </Stack>
  );
}

function Allotments({ contract }: { contract: Contract }) {
  const can = useCan();
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['property', contract.propertyId],
    queryFn: () => call('getProperty', { params: { id: contract.propertyId } }),
  });
  const tz = detail.data?.property.timeZone;
  const [start, setStart] = useState<string | null>(null);
  const from = start ?? (tz ? localDate(tz) : null);
  const to = from ? addDays(from, SPAN - 1) : null;
  const grid = useQuery({
    queryKey: ['allotments', contract.id, from],
    queryFn: () => {
      if (!from || !to) throw new Error('no range');
      return call('getAllotments', { params: { id: contract.id }, query: { from, to } });
    },
    enabled: from !== null,
  });

  const [roomType, setRoomType] = useState<string | null>(null);
  const [range, setRange] = useState<[string | null, string | null]>([null, null]);
  const [rooms, setRooms] = useState<number | string>(2);
  const set = useIdempotentAction(
    (v: { roomTypeId: string; from: string; to: string; rooms: number }, key) =>
      call('setAllotments', { params: { id: contract.id }, body: v, key }),
  );

  const roomTypes = detail.data?.roomTypes ?? [];
  const nights = from ? Array.from({ length: SPAN }, (_, i) => addDays(from, i)) : [];
  const byKey = new Map((grid.data?.rows ?? []).map((r) => [`${r.roomTypeId}|${r.night}`, r]));
  const used = (grid.data?.rows ?? []).map((r) => r.roomTypeId);
  const rtRows = roomTypes.filter((r) => used.includes(r.id));
  const rt = roomType ?? roomTypes[0]?.id ?? null;
  const rFrom = range[0] ?? from;
  const rTo = range[1] ?? to;

  async function save(): Promise<void> {
    if (!rt || !rFrom || !rTo) return;
    try {
      await set.run({ roomTypeId: rt, from: rFrom, to: rTo, rooms: Number(rooms) });
      await qc.invalidateQueries({ queryKey: ['allotments'] });
    } catch (e) {
      notifyProblem(e);
    }
  }

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Group justify="space-between">
          <Text fw={600}>
            Allotments {from} to {to}
          </Text>
          <Group gap="xs">
            <Button variant="default" onClick={() => from && setStart(addDays(from, -SPAN))}>
              Earlier
            </Button>
            <Button variant="default" onClick={() => from && setStart(addDays(from, SPAN))}>
              Later
            </Button>
          </Group>
        </Group>
        {grid.isPending && grid.fetchStatus !== 'idle' ? <Loading /> : null}
        {grid.isError ? <ErrorBox error={grid.error} /> : null}
        {grid.data && rtRows.length === 0 ? <Empty>No allotment in this range.</Empty> : null}
        {rtRows.length > 0 ? (
          <Table.ScrollContainer minWidth={600}>
            <Table aria-label="Allotment usage" withColumnBorders>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Room type</Table.Th>
                  {nights.map((n) => (
                    <Table.Th key={n} ta="center">
                      {n.slice(5)}
                    </Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rtRows.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Th scope="row">{r.name}</Table.Th>
                    {nights.map((n) => {
                      const a = byKey.get(`${r.id}|${n}`);
                      return (
                        <Table.Td key={n} ta="center" c={a?.released ? 'dimmed' : undefined}>
                          {a ? (
                            <Text
                              size="xs"
                              title={`sold ${a.sold}, held ${a.held}, allotted ${a.allotted}${a.released ? ', released to free sale' : ''}`}
                            >
                              {a.sold + a.held}/{a.allotted}
                              {a.released ? ' R' : ''}
                            </Text>
                          ) : null}
                        </Table.Td>
                      );
                    })}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : null}
        <Text size="xs" c="dimmed">
          Cell: sold + held / allotted. R = already released back to free sale.
        </Text>
        {can('allotment.write') ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Group align="flex-end">
              <Select
                label="Room type"
                data={roomTypes.map((r) => ({ value: r.id, label: r.name }))}
                value={rt}
                allowDeselect={false}
                onChange={setRoomType}
              />
              <DatePickerInput
                type="range"
                label="Dates"
                value={[rFrom, rTo]}
                onChange={setRange}
                w={260}
              />
              <NumberInput
                label="Rooms per night"
                min={0}
                value={rooms}
                onChange={setRooms}
                w={120}
              />
              <Button type="submit" loading={set.isRunning}>
                Set allotment
              </Button>
            </Group>
          </form>
        ) : null}
      </Stack>
    </Card>
  );
}
