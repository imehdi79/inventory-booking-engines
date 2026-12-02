import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Button,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Timeline,
  Title,
} from '@mantine/core';
import { Link, useParams } from 'react-router';
import { notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from '../lib/api';
import { ErrorBox, Loading } from '../components/States';
import { StatusBadge } from '../components/StatusBadge';
import { fmtDateTime, fmtMoney, moneyOf, NIGHT_KEYS, presentKeys } from '../lib/format';
import { useCan } from '../lib/session';

const SUMMARY_KEYS = [
  ['priceTotal', 'Price total'],
  ['netTotal', 'Net total'],
  ['sellTotal', 'Sell total'],
  ['marginTotal', 'Margin total'],
  ['penaltyNet', 'Penalty (net)'],
  ['penaltySell', 'Penalty (sell)'],
] as const;

export function Component() {
  const { id = '' } = useParams();
  const can = useCan();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const detail = useQuery({
    queryKey: ['booking', id],
    queryFn: () => call('getBooking', { params: { id } }),
  });
  const quote = useQuery({
    queryKey: ['cancellation-quote', id],
    queryFn: () => call('cancellationQuote', { params: { id } }),
    enabled: asking,
  });
  const cancel = useIdempotentAction((_: null, key) =>
    call('cancel', { params: { id }, body: {}, key }),
  );

  async function onCancel(): Promise<void> {
    try {
      await cancel.run(null);
      setAsking(false);
      await qc.invalidateQueries({ queryKey: ['booking', id] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
    } catch (e) {
      notifyProblem(e);
    }
  }

  if (detail.isPending) return <Loading />;
  if (detail.isError) return <ErrorBox error={detail.error} />;
  const { booking: b, nights, events } = detail.data;
  const nightKeys = presentKeys(nights, NIGHT_KEYS);
  const cancellable = b.status === 'held' || b.status === 'confirmed';

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>
          Booking {b.ref} <StatusBadge status={b.status} />
        </Title>
        <Group>
          <Anchor component={Link} to="/bookings" size="sm">
            Back to bookings
          </Anchor>
          {can('booking.cancel') && cancellable ? (
            <Button color="red" variant="light" onClick={() => setAsking(true)}>
              Cancel booking
            </Button>
          ) : null}
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <Info label="Guest" value={b.guestName} />
        <Info label="Stay" value={`${b.checkIn} to ${b.checkOut}`} />
        <Info label="Rooms" value={String(b.rooms)} />
        <Info label="Charge" value={b.paymentChargeId ?? '—'} />
        {SUMMARY_KEYS.map(([k, label]) => {
          const m = moneyOf(b, k);
          return m ? <Info key={k} label={label} value={fmtMoney(m)} /> : null;
        })}
      </SimpleGrid>

      <Title order={3}>Nights</Title>
      <Table.ScrollContainer minWidth={400}>
        <Table aria-label="Nights">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Night</Table.Th>
              <Table.Th>Source</Table.Th>
              {nightKeys.map(([k, l]) => (
                <Table.Th key={k}>{l}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {nights.map((n) => (
              <Table.Tr key={n.night}>
                <Table.Td>{n.night}</Table.Td>
                <Table.Td>{n.source}</Table.Td>
                {nightKeys.map(([k]) => (
                  <Table.Td key={k}>{fmtMoney(moneyOf(n, k))}</Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Title order={3}>Audit timeline</Title>
      <Timeline active={events.length} bulletSize={14} lineWidth={2} aria-label="Audit timeline">
        {events.map((ev) => (
          <Timeline.Item
            key={ev.id}
            title={`${ev.type}: ${ev.fromStatus ?? 'new'} → ${ev.toStatus}`}
          >
            <Text size="xs" c="dimmed">
              {fmtDateTime(ev.createdAt)} · #{ev.seq}
              {ev.actorUserId ? ` · user ${ev.actorUserId.slice(0, 8)}` : ' · system'}
            </Text>
          </Timeline.Item>
        ))}
      </Timeline>

      <Modal opened={asking} onClose={() => setAsking(false)} title="Cancel this booking?">
        <Stack>
          {quote.isPending ? <Loading /> : null}
          {quote.isError ? <ErrorBox error={quote.error} /> : null}
          {quote.data ? (
            <Alert color={quote.data.free ? 'green' : 'orange'} title="Penalty preview">
              <Text size="sm">
                Policy {quote.data.policy}, property-local date {quote.data.localDate}.
              </Text>
              <Text size="sm" fw={600}>
                {quote.data.free ? 'Free cancellation.' : 'A penalty applies.'}
              </Text>
              {quote.data.penaltyNet ? (
                <Text size="sm">Penalty (net): {fmtMoney(quote.data.penaltyNet)}</Text>
              ) : null}
              {quote.data.penaltySell ? (
                <Text size="sm">Penalty (sell): {fmtMoney(quote.data.penaltySell)}</Text>
              ) : null}
            </Alert>
          ) : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setAsking(false)}>
              Keep booking
            </Button>
            <Button
              color="red"
              disabled={!quote.data}
              loading={cancel.isRunning}
              onClick={() => void onCancel()}
            >
              Confirm cancellation
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={500}>{value}</Text>
    </div>
  );
}
