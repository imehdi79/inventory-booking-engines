import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Chip,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { addDays, localDate, type AriCell, type AriSet } from '@repo/contracts';
import { notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from '../lib/api';
import { Empty, ErrorBox, Loading, NoPermission } from '../components/States';
import { fmtMoney } from '../lib/format';
import { useCan } from '../lib/session';

const WINDOW = 28;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface UpdateVars {
  propertyId: string;
  roomTypeId: string;
  ratePlanId: string;
  from: string;
  to: string;
  weekdays?: number[];
  set: AriSet;
}

const TRI = [
  { value: '', label: 'No change' },
  { value: 'true', label: 'On' },
  { value: 'false', label: 'Off' },
];
const tri = (v: string | null): boolean | undefined =>
  v === 'true' ? true : v === 'false' ? false : undefined;

export function Component() {
  const can = useCan();
  const qc = useQueryClient();
  const properties = useQuery({ queryKey: ['properties'], queryFn: () => call('listProperties') });
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [fromOverride, setFrom] = useState<string | null>(null);
  const [editing, setEditing] = useState<AriCell | null>(null);

  const selected = propertyId ?? properties.data?.[0]?.id ?? null;
  const prop = properties.data?.find((p) => p.id === selected);
  const from = fromOverride ?? (prop ? localDate(prop.timeZone) : null);
  const to = from ? addDays(from, WINDOW - 1) : null;

  const grid = useQuery({
    queryKey: ['ari', selected, from],
    queryFn: () => {
      if (!selected || !from || !to) throw new Error('no property');
      return call('getAri', { query: { propertyId: selected, from, to } });
    },
    enabled: selected !== null && from !== null && can('ari.read'),
  });

  const update = useIdempotentAction((v: UpdateVars, key) => call('updateAri', { body: v, key }));
  async function send(v: UpdateVars): Promise<boolean> {
    try {
      const r = await update.run(v);
      await qc.invalidateQueries({ queryKey: ['ari'] });
      void qc.invalidateQueries({ queryKey: ['channel-events'] });
      return r.nightsChanged >= 0;
    } catch (e) {
      notifyProblem(e);
      return false;
    }
  }

  if (!can('ari.read')) return <NoPermission />;
  const writable = can('ari.write');
  const nights = from ? Array.from({ length: WINDOW }, (_, i) => addDays(from, i)) : [];
  const cells = new Map<string, AriCell>();
  const basePlans = new Set(
    grid.data?.ratePlans.filter((r) => r.parentRatePlanId === null).map((r) => r.id),
  );
  for (const c of grid.data?.cells ?? []) {
    if (basePlans.has(c.ratePlanId)) cells.set(`${c.roomTypeId}|${c.night}`, c);
  }

  return (
    <Stack>
      <Title order={2}>ARI calendar</Title>
      {properties.isError ? <ErrorBox error={properties.error} /> : null}
      <Group align="flex-end">
        <Select
          label="Property"
          data={(properties.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
          value={selected}
          allowDeselect={false}
          onChange={(v) => {
            setPropertyId(v);
            setFrom(null);
          }}
        />
        <Button variant="default" onClick={() => from && setFrom(addDays(from, -14))}>
          Earlier
        </Button>
        <Button variant="default" onClick={() => setFrom(null)}>
          Today
        </Button>
        <Button variant="default" onClick={() => from && setFrom(addDays(from, 14))}>
          Later
        </Button>
        <Text size="sm" c="dimmed">
          {from} to {to}
        </Text>
      </Group>

      {grid.isPending && grid.fetchStatus !== 'idle' ? <Loading /> : null}
      {grid.isError ? <ErrorBox error={grid.error} /> : null}
      {grid.data && grid.data.roomTypes.length === 0 ? <Empty>No room types.</Empty> : null}
      {grid.data && grid.data.roomTypes.length > 0 ? (
        <Table.ScrollContainer minWidth={600}>
          <Table aria-label="ARI grid" withColumnBorders stickyHeader>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Room type</Table.Th>
                {nights.map((n) => (
                  <Table.Th key={n} ta="center">
                    <Text size="xs" span>
                      {DAYS[(new Date(`${n}T00:00:00Z`).getUTCDay() + 6) % 7]}
                    </Text>
                    <br />
                    {n.slice(5)}
                  </Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {grid.data.roomTypes.map((rt) => (
                <Table.Tr key={rt.id}>
                  <Table.Th scope="row">{rt.name}</Table.Th>
                  {nights.map((n) => {
                    const c = cells.get(`${rt.id}|${n}`);
                    return (
                      <Table.Td
                        key={n}
                        p={2}
                        bg={c?.stopSell ? 'var(--mantine-color-red-light)' : undefined}
                      >
                        {c ? (
                          <CellView cell={c} editable={writable} onEdit={() => setEditing(c)} />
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
        Cell: free rooms / total (allotted rooms in brackets), price, S = stop-sell, L = minimum
        stay, A = closed to arrival, D = closed to departure.
      </Text>

      {writable && grid.data && selected ? (
        <BulkForm
          propertyId={selected}
          from={from ?? ''}
          grid={grid.data}
          running={update.isRunning}
          onSubmit={send}
        />
      ) : null}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.night}` : ''}
      >
        {editing ? (
          <NightEditor
            key={`${editing.roomTypeId}|${editing.night}`}
            cell={editing}
            running={update.isRunning}
            onSubmit={async (set) => {
              if (!selected) return;
              const ok = await send({
                propertyId: selected,
                roomTypeId: editing.roomTypeId,
                ratePlanId: editing.ratePlanId,
                from: editing.night,
                to: editing.night,
                set,
              });
              if (ok) setEditing(null);
            }}
          />
        ) : null}
      </Modal>
    </Stack>
  );
}

function CellView({
  cell,
  editable,
  onEdit,
}: {
  cell: AriCell;
  editable: boolean;
  onEdit: () => void;
}) {
  const free = cell.total - cell.allotted - cell.freeSold - cell.freeHeld;
  const flags = [
    cell.stopSell ? 'S' : '',
    cell.minLos > 1 ? `L${cell.minLos}` : '',
    cell.cta ? 'A' : '',
    cell.ctd ? 'D' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const body = (
    <Stack gap={0} align="center" miw={52}>
      <Text size="xs" fw={600}>
        {free}/{cell.total}
        {cell.allotted > 0 ? ` (${cell.allotted})` : ''}
      </Text>
      {cell.price ? (
        <Text size="xs" c="dimmed">
          {fmtMoney(cell.price).replace(/\.00$/, '')}
        </Text>
      ) : null}
      <Text size="xs" c="red" h={14}>
        {flags}
      </Text>
    </Stack>
  );
  return editable ? (
    <UnstyledButton onClick={onEdit} aria-label={`Edit ${cell.night}`} w="100%">
      {body}
    </UnstyledButton>
  ) : (
    body
  );
}

function NightEditor({
  cell,
  running,
  onSubmit,
}: {
  cell: AriCell;
  running: boolean;
  onSubmit: (set: AriSet) => Promise<void>;
}) {
  const [total, setTotal] = useState<number | string>(cell.total);
  const [stop, setStop] = useState(cell.stopSell);
  const [price, setPrice] = useState<number | string>(
    cell.price ? cell.price.amountMinor / 100 : '',
  );
  const [minLos, setMinLos] = useState<number | string>(cell.minLos);
  const [cta, setCta] = useState(cell.cta);
  const [ctd, setCtd] = useState(cell.ctd);

  function submit(): void {
    const set: AriSet = {};
    if (Number(total) !== cell.total) set.total = Number(total);
    if (stop !== cell.stopSell) set.stopSell = stop;
    if (price !== '' && Math.round(Number(price) * 100) !== cell.price?.amountMinor) {
      set.priceMinor = Math.round(Number(price) * 100);
    }
    if (Number(minLos) !== cell.minLos) set.minLos = Number(minLos);
    if (cta !== cell.cta) set.cta = cta;
    if (ctd !== cell.ctd) set.ctd = ctd;
    void onSubmit(set);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack>
        <NumberInput label="Total rooms" min={0} value={total} onChange={setTotal} />
        <NumberInput
          label="Price (major units)"
          min={0}
          decimalScale={2}
          value={price}
          onChange={setPrice}
        />
        <NumberInput label="Minimum stay" min={1} value={minLos} onChange={setMinLos} />
        <Switch
          label="Stop-sell"
          checked={stop}
          onChange={(e) => setStop(e.currentTarget.checked)}
        />
        <Switch
          label="Closed to arrival"
          checked={cta}
          onChange={(e) => setCta(e.currentTarget.checked)}
        />
        <Switch
          label="Closed to departure"
          checked={ctd}
          onChange={(e) => setCtd(e.currentTarget.checked)}
        />
        <Button type="submit" loading={running}>
          Save night
        </Button>
      </Stack>
    </form>
  );
}

function BulkForm({
  propertyId,
  from,
  grid,
  running,
  onSubmit,
}: {
  propertyId: string;
  from: string;
  grid: {
    roomTypes: { id: string; name: string }[];
    ratePlans: { id: string; code: string; parentRatePlanId: string | null }[];
  };
  running: boolean;
  onSubmit: (v: UpdateVars) => Promise<boolean>;
}) {
  const bases = grid.ratePlans.filter((r) => r.parentRatePlanId === null);
  const [roomType, setRoomType] = useState<string | null>(null);
  const [plan, setPlan] = useState<string | null>(null);
  const [range, setRange] = useState<[string | null, string | null]>([null, null]);
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [total, setTotal] = useState<number | string>('');
  const [price, setPrice] = useState<number | string>('');
  const [minLos, setMinLos] = useState<number | string>('');
  const [stop, setStop] = useState<string | null>('');
  const [cta, setCta] = useState<string | null>('');
  const [ctd, setCtd] = useState<string | null>('');

  const rt = roomType ?? grid.roomTypes[0]?.id ?? null;
  const rp = plan ?? bases[0]?.id ?? null;
  const rFrom = range[0] ?? from;
  const rTo = range[1] ?? addDays(rFrom, 6);

  function submit(): void {
    if (!rt || !rp) return;
    const set: AriSet = {};
    if (total !== '') set.total = Number(total);
    if (price !== '') set.priceMinor = Math.round(Number(price) * 100);
    if (minLos !== '') set.minLos = Number(minLos);
    if (tri(stop) !== undefined) set.stopSell = tri(stop);
    if (tri(cta) !== undefined) set.cta = tri(cta);
    if (tri(ctd) !== undefined) set.ctd = tri(ctd);
    void onSubmit({
      propertyId,
      roomTypeId: rt,
      ratePlanId: rp,
      from: rFrom,
      to: rTo,
      weekdays: weekdays.length ? weekdays.map(Number) : undefined,
      set,
    });
  }

  return (
    <Card withBorder>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack gap="sm">
          <Text fw={600}>Bulk update</Text>
          <Group align="flex-end">
            <Select
              label="Room type"
              data={grid.roomTypes.map((r) => ({ value: r.id, label: r.name }))}
              value={rt}
              allowDeselect={false}
              onChange={setRoomType}
            />
            <Select
              label="Rate plan (for price and restrictions)"
              data={bases.map((r) => ({ value: r.id, label: r.code }))}
              value={rp}
              allowDeselect={false}
              onChange={setPlan}
            />
            <DatePickerInput
              type="range"
              label="Date range"
              value={[rFrom, rTo]}
              onChange={setRange}
              w={260}
            />
          </Group>
          <div>
            <Text size="xs" c="dimmed">
              Weekdays (none selected = every day)
            </Text>
            <Chip.Group multiple value={weekdays} onChange={setWeekdays}>
              <Group gap="xs">
                {DAYS.map((d, i) => (
                  <Chip key={d} value={String(i + 1)} size="xs">
                    {d}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
          </div>
          <Group align="flex-end">
            <NumberInput label="Total rooms" min={0} value={total} onChange={setTotal} w={110} />
            <NumberInput
              label="Price (major)"
              min={0}
              decimalScale={2}
              value={price}
              onChange={setPrice}
              w={110}
            />
            <NumberInput label="Min stay" min={1} value={minLos} onChange={setMinLos} w={90} />
            <Select
              label="Stop-sell"
              data={TRI}
              value={stop}
              allowDeselect={false}
              onChange={setStop}
              w={110}
            />
            <Select
              label="CTA"
              data={TRI}
              value={cta}
              allowDeselect={false}
              onChange={setCta}
              w={110}
            />
            <Select
              label="CTD"
              data={TRI}
              value={ctd}
              allowDeselect={false}
              onChange={setCtd}
              w={110}
            />
            <Button type="submit" loading={running}>
              Apply to range
            </Button>
          </Group>
        </Stack>
      </form>
    </Card>
  );
}
