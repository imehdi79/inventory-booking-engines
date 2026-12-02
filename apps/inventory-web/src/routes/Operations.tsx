import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import {
  inventoryEndpoints as ep,
  type Adjustment,
  type IssueResult,
  type Transfer,
} from '@repo/contracts';
import { call } from '../lib/api';
import { money } from '../lib/format';
import { Async, Empty, useAct, useItems, useWarehouses } from '../lib/queries';
import { useCan, useSession } from '../lib/session';

/** The warehouse a scoped user works in, else the first one. */
function useDefaultWarehouse(): string | null {
  const me = useSession((s) => s.me);
  const whs = useWarehouses();
  const scoped = me?.roles.find((r) => r.scope?.type === 'warehouse')?.scope?.id;
  return scoped ?? whs.data?.[0]?.id ?? null;
}

function ItemSelect({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const items = useItems();
  return (
    <Select
      label="Item"
      searchable
      value={value}
      onChange={onChange}
      data={(items.data ?? []).map((i) => ({ value: i.id, label: `${i.sku} ${i.name}` }))}
    />
  );
}

function WarehouseSelect({
  label = 'Warehouse',
  value,
  onChange,
}: {
  label?: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const whs = useWarehouses();
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      data={(whs.data ?? []).map((w) => ({ value: w.id, label: `${w.code} ${w.name}` }))}
    />
  );
}

const asNum = (v: number | string): number => (v === '' ? 0 : Number(v));

function ReceiveForm() {
  const def = useDefaultWarehouse();
  const items = useItems();
  const [itemId, setItemId] = useState<string | null>(null);
  const [wh, setWh] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(10);
  const [cost, setCost] = useState<number | string>('');
  const [lotCode, setLotCode] = useState('');
  const [expiry, setExpiry] = useState('');
  const item = items.data?.find((i) => i.id === itemId);
  const warehouseId = wh ?? def;
  const act = useAct(
    (v: { itemId: string; warehouseId: string }, key: string) =>
      call(ep.receive, {
        key,
        body: {
          ...v,
          qty: asNum(qty),
          unitCostMinor: cost === '' ? undefined : asNum(cost),
          lot: item?.lotTracked ? { code: lotCode, expiryDate: expiry } : undefined,
        },
      }),
    () => notifications.show({ color: 'green', message: 'Stock received' }),
  );
  const ready = itemId !== null && warehouseId !== null && asNum(qty) > 0;
  return (
    <Card withBorder>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void act.submit({ itemId, warehouseId });
        }}
      >
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <ItemSelect value={itemId} onChange={setItemId} />
            <WarehouseSelect value={warehouseId} onChange={setWh} />
            <NumberInput
              label="Quantity"
              min={1}
              allowDecimal={false}
              value={qty}
              onChange={setQty}
            />
            <NumberInput
              label="Unit cost (cents, optional)"
              description="Only admins and managers may set it"
              min={0}
              allowDecimal={false}
              value={cost}
              onChange={setCost}
            />
            {item?.lotTracked ? (
              <>
                <TextInput
                  label="Lot code"
                  required
                  value={lotCode}
                  onChange={(e) => setLotCode(e.currentTarget.value)}
                />
                <TextInput
                  label="Expiry date"
                  type="date"
                  required
                  value={expiry}
                  onChange={(e) => setExpiry(e.currentTarget.value)}
                />
              </>
            ) : null}
          </SimpleGrid>
          <div>
            <Button type="submit" disabled={!ready} loading={act.isRunning}>
              Receive
            </Button>
          </div>
        </Stack>
      </form>
    </Card>
  );
}

function IssueForm() {
  const def = useDefaultWarehouse();
  const [itemId, setItemId] = useState<string | null>(null);
  const [wh, setWh] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(30);
  const [result, setResult] = useState<IssueResult | null>(null);
  const warehouseId = wh ?? def;
  const act = useAct(
    (v: { itemId: string; warehouseId: string }, key: string) =>
      call(ep.issue, { key, body: { ...v, qty: asNum(qty) } }),
    setResult,
  );
  const ready = itemId !== null && warehouseId !== null && asNum(qty) > 0;
  return (
    <Stack>
      <Card withBorder>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void act.submit({ itemId, warehouseId });
          }}
        >
          <Stack>
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <ItemSelect value={itemId} onChange={setItemId} />
              <WarehouseSelect value={warehouseId} onChange={setWh} />
              <NumberInput
                label="Quantity"
                min={1}
                allowDecimal={false}
                value={qty}
                onChange={setQty}
              />
            </SimpleGrid>
            <div>
              <Button type="submit" disabled={!ready} loading={act.isRunning}>
                Issue
              </Button>
            </div>
          </Stack>
        </form>
      </Card>
      {result ? (
        <Card withBorder aria-label="FEFO picks">
          <Title order={4}>FEFO picks</Title>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Lot</Table.Th>
                <Table.Th>Expiry</Table.Th>
                <Table.Th ta="right">Qty</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {result.picks.map((p, i) => (
                <Table.Tr key={`${p.lotId ?? 'none'}-${i}`}>
                  <Table.Td>{p.lotCode ?? '(no lot)'}</Table.Td>
                  <Table.Td>{p.expiryDate ?? ''}</Table.Td>
                  <Table.Td ta="right">{p.qty}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      ) : null}
    </Stack>
  );
}

function TransferPanel() {
  const def = useDefaultWarehouse();
  const whs = useWarehouses();
  const canShip = useCan('transfer.ship');
  const canReceive = useCan('transfer.receive');
  const canCancel = useCan('transfer.cancel');
  const [itemId, setItemId] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(5);
  const fromId = from ?? def;
  const toId = to ?? whs.data?.find((w) => w.id !== fromId)?.id ?? null;
  const list = useQuery({ queryKey: ['transfers'], queryFn: () => call(ep.listTransfers) });
  const code = (id: string) => whs.data?.find((w) => w.id === id)?.code ?? id.slice(0, 8);
  const ship = useAct((v: { itemId: string; from: string; to: string }, key: string) =>
    call(ep.shipTransfer, {
      key,
      body: {
        itemId: v.itemId,
        fromWarehouseId: v.from,
        toWarehouseId: v.to,
        qty: asNum(qty),
      },
    }),
  );
  const receive = useAct((id: string, key: string) =>
    call(ep.receiveTransfer, { params: { id }, body: {}, key }),
  );
  const cancel = useAct((id: string, key: string) =>
    call(ep.cancelTransfer, { params: { id }, body: {}, key }),
  );
  const ready = itemId !== null && fromId !== null && toId !== null && asNum(qty) > 0;
  const items = useItems();
  const sku = (t: Transfer) =>
    items.data?.find((i) => i.id === t.itemId)?.sku ?? t.itemId.slice(0, 8);
  return (
    <Stack>
      {canShip ? (
        <Card withBorder>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) void ship.submit({ itemId, from: fromId, to: toId });
            }}
          >
            <Stack>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <ItemSelect value={itemId} onChange={setItemId} />
                <NumberInput
                  label="Quantity"
                  min={1}
                  allowDecimal={false}
                  value={qty}
                  onChange={setQty}
                />
                <WarehouseSelect label="From" value={fromId} onChange={setFrom} />
                <WarehouseSelect label="To" value={toId} onChange={setTo} />
              </SimpleGrid>
              <div>
                <Button type="submit" disabled={!ready} loading={ship.isRunning}>
                  Ship transfer
                </Button>
              </div>
            </Stack>
          </form>
        </Card>
      ) : null}
      <Title order={4}>Transfers</Title>
      <Async q={list}>
        {(rows) => {
          if (rows.length === 0) return <Empty>No transfers.</Empty>;
          const hasValue = rows.some((t) => t.value !== undefined);
          return (
            <Table.ScrollContainer minWidth={560}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Item</Table.Th>
                    <Table.Th>Route</Table.Th>
                    <Table.Th ta="right">Qty</Table.Th>
                    {hasValue ? <Table.Th ta="right">Value</Table.Th> : null}
                    <Table.Th>Status</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((t) => (
                    <Table.Tr key={t.id}>
                      <Table.Td>{sku(t)}</Table.Td>
                      <Table.Td>
                        {code(t.fromWarehouseId)} to {code(t.toWarehouseId)}
                      </Table.Td>
                      <Table.Td ta="right">{t.qty}</Table.Td>
                      {hasValue ? (
                        <Table.Td ta="right">{t.value ? money(t.value) : ''}</Table.Td>
                      ) : null}
                      <Table.Td>
                        <Badge variant="light">{t.status}</Badge>
                      </Table.Td>
                      <Table.Td>
                        {t.status === 'shipped' ? (
                          <Button.Group>
                            {canReceive ? (
                              <Button
                                size="xs"
                                loading={receive.isRunning}
                                onClick={() => void receive.submit(t.id)}
                              >
                                Receive
                              </Button>
                            ) : null}
                            {canCancel ? (
                              <Button
                                size="xs"
                                variant="default"
                                loading={cancel.isRunning}
                                onClick={() => void cancel.submit(t.id)}
                              >
                                Cancel
                              </Button>
                            ) : null}
                          </Button.Group>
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

function AdjustForm() {
  const def = useDefaultWarehouse();
  const items = useItems();
  const [itemId, setItemId] = useState<string | null>(null);
  const [wh, setWh] = useState<string | null>(null);
  const [lotId, setLotId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(-1);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<Adjustment | null>(null);
  const warehouseId = wh ?? def;
  const item = items.data?.find((i) => i.id === itemId);
  const detail = useQuery({
    queryKey: ['item', itemId],
    queryFn: () => call(ep.getItem, { params: { itemId: itemId ?? '' } }),
    enabled: item?.lotTracked === true,
  });
  const lots = (detail.data?.lots ?? []).filter((l) => l.warehouseId === warehouseId);
  const act = useAct(
    (v: { itemId: string; warehouseId: string }, key: string) =>
      call(ep.requestAdjustment, {
        key,
        body: {
          ...v,
          lotId: item?.lotTracked ? (lotId ?? lots[0]?.lotId) : undefined,
          qty: asNum(qty),
          reason: reason.trim(),
        },
      }),
    setResult,
  );
  const ready = itemId !== null && warehouseId !== null && asNum(qty) !== 0 && reason.trim() !== '';
  return (
    <Stack>
      <Card withBorder>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void act.submit({ itemId, warehouseId });
          }}
        >
          <Stack>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <ItemSelect value={itemId} onChange={setItemId} />
              <WarehouseSelect value={warehouseId} onChange={setWh} />
              {item?.lotTracked ? (
                <Select
                  label="Lot"
                  value={lotId ?? lots[0]?.lotId ?? null}
                  onChange={setLotId}
                  data={lots.map((l) => ({
                    value: l.lotId,
                    label: `${l.code} (exp ${l.expiryDate}, ${l.onHand})`,
                  }))}
                />
              ) : null}
              <NumberInput
                label="Quantity (negative removes stock)"
                allowDecimal={false}
                value={qty}
                onChange={setQty}
              />
            </SimpleGrid>
            <Textarea
              label="Reason"
              required
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
            <div>
              <Button type="submit" disabled={!ready} loading={act.isRunning}>
                Request adjustment
              </Button>
            </div>
          </Stack>
        </form>
      </Card>
      {result ? (
        <Text role="status">
          Adjustment{' '}
          <Badge color={result.status === 'posted' ? 'green' : 'yellow'}>
            {result.status === 'pending_approval' ? 'waiting for approval' : result.status}
          </Badge>
          {result.value ? ` (value ${money(result.value)})` : null}
        </Text>
      ) : null}
    </Stack>
  );
}

export function Component() {
  const canReceive = useCan('stock.receive');
  const canIssue = useCan('stock.issue');
  const canShip = useCan('transfer.ship');
  const canRecv = useCan('transfer.receive');
  const canTransfer = canShip || canRecv;
  const canAdjust = useCan('stock.adjust.request');
  const tabs = [
    { id: 'receive', label: 'Receive', show: canReceive, body: <ReceiveForm /> },
    { id: 'issue', label: 'Issue', show: canIssue, body: <IssueForm /> },
    { id: 'transfers', label: 'Transfers', show: canTransfer, body: <TransferPanel /> },
    { id: 'adjust', label: 'Adjustment', show: canAdjust, body: <AdjustForm /> },
  ].filter((t) => t.show);
  const first = tabs[0];
  if (!first) return <Empty>Your role has no stock operations.</Empty>;
  return (
    <Stack>
      <Title order={2}>Operations</Title>
      <Tabs defaultValue={first.id} keepMounted={false}>
        <Tabs.List>
          {tabs.map((t) => (
            <Tabs.Tab key={t.id} value={t.id}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {tabs.map((t) => (
          <Tabs.Panel key={t.id} value={t.id} pt="md">
            {t.body}
          </Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
