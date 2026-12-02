import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Group,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { addDays, localDate, type AvailabilityOption, type Booking } from '@repo/contracts';
import { notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from '../lib/api';
import { HoldPanel } from '../components/HoldPanel';
import { Empty, ErrorBox, Loading, NoPermission } from '../components/States';
import { fmtMoney, moneyOf, nextFriday, NIGHT_KEYS, presentKeys, TOTAL_KEYS } from '../lib/format';
import { useCan } from '../lib/session';

const REASON_TEXT: Record<string, string> = {
  STOP_SELL: 'Closed for sale on at least one night',
  NO_AVAILABILITY: 'Sold out on at least one night',
  CTA: 'Closed to arrival on the check-in date',
  CTD: 'Closed to departure on the check-out date',
  MIN_LOS: 'Shorter than the minimum stay',
};

interface Submitted {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  rooms: number;
}

export function Component() {
  const can = useCan();
  const properties = useQuery({ queryKey: ['properties'], queryFn: () => call('listProperties') });
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [range, setRange] = useState<[string | null, string | null]>([null, null]);
  const [rooms, setRooms] = useState<number | string>(1);
  const [guest, setGuest] = useState('Test Guest');
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const [held, setHeld] = useState<Booking | null>(null);

  const selected = propertyId ?? properties.data?.[0]?.id ?? null;
  const prop = properties.data?.find((p) => p.id === selected);
  const friday = prop ? nextFriday(localDate(prop.timeZone), addDays) : null;
  const checkIn = range[0] ?? friday;
  const checkOut = range[1] ?? (friday ? addDays(friday, 2) : null);

  const availability = useQuery({
    queryKey: ['availability', submitted],
    queryFn: () => {
      if (!submitted) throw new Error('no search');
      return call('searchAvailability', { query: { ...submitted } });
    },
    enabled: submitted !== null,
  });

  const hold = useIdempotentAction((o: AvailabilityOption, key) => {
    if (!submitted) return Promise.reject(new Error('no search'));
    return call('hold', {
      key,
      body: {
        propertyId: submitted.propertyId,
        roomTypeId: o.roomTypeId,
        ratePlanId: o.ratePlanId,
        checkIn: submitted.checkIn,
        checkOut: submitted.checkOut,
        rooms: submitted.rooms,
        guestName: guest.trim() || 'Guest',
      },
    });
  });

  async function onHold(o: AvailabilityOption): Promise<void> {
    try {
      setHeld(await hold.run(o));
    } catch (e) {
      notifyProblem(e);
    }
  }

  if (!can('availability.search')) return <NoPermission />;
  const options = availability.data?.options ?? [];
  const totals = presentKeys(options, TOTAL_KEYS);

  return (
    <Stack>
      <Title order={2}>Search & book</Title>
      {properties.isPending ? <Loading /> : null}
      {properties.isError ? <ErrorBox error={properties.error} /> : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (selected && checkIn && checkOut) {
            setHeld(null);
            setSubmitted({ propertyId: selected, checkIn, checkOut, rooms: Number(rooms) || 1 });
          }
        }}
      >
        <Group align="flex-end" wrap="wrap">
          <Select
            label="Property"
            data={(properties.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
            value={selected}
            allowDeselect={false}
            onChange={(v) => {
              setPropertyId(v);
              setRange([null, null]);
            }}
          />
          <DatePickerInput
            type="range"
            label="Check-in to check-out"
            value={[checkIn, checkOut]}
            onChange={setRange}
            minDate={prop ? localDate(prop.timeZone) : undefined}
            w={260}
          />
          <NumberInput label="Rooms" min={1} max={20} value={rooms} onChange={setRooms} w={80} />
          <TextInput label="Guest name" value={guest} onChange={(e) => setGuest(e.target.value)} />
          <Button type="submit" loading={availability.isFetching} disabled={!selected}>
            Search
          </Button>
        </Group>
      </form>

      {availability.isError ? <ErrorBox error={availability.error} /> : null}
      {availability.isFetching && !availability.data ? <Loading /> : null}
      {availability.data && options.length === 0 ? <Empty>No room types found.</Empty> : null}
      {options.length > 0 ? (
        <Table.ScrollContainer minWidth={720}>
          <Table aria-label="Availability">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Room</Table.Th>
                <Table.Th>Rate</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Left</Table.Th>
                {totals.map(([k, label]) => (
                  <Table.Th key={k}>{label}</Table.Th>
                ))}
                <Table.Th>Per night</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {options.map((o) => {
                const nightKeys = presentKeys(o.nights, NIGHT_KEYS);
                return (
                  <Table.Tr key={`${o.roomTypeId}-${o.ratePlanId}`}>
                    <Table.Td>{o.roomTypeName}</Table.Td>
                    <Table.Td>
                      {o.ratePlanCode}
                      <Text size="xs" c="dimmed">
                        {o.cancellationPolicy}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {o.bookable ? (
                        <Badge color="green">Bookable</Badge>
                      ) : (
                        <Stack gap={2}>
                          {o.reasons.map((r) => (
                            <div key={r}>
                              <Badge color="red" variant="light">
                                {r}
                              </Badge>{' '}
                              <Text span size="xs" c="dimmed">
                                {REASON_TEXT[r] ?? ''}
                              </Text>
                            </div>
                          ))}
                        </Stack>
                      )}
                    </Table.Td>
                    <Table.Td>{o.roomsLeft}</Table.Td>
                    {totals.map(([k]) => (
                      <Table.Td key={k}>{fmtMoney(moneyOf(o, k))}</Table.Td>
                    ))}
                    <Table.Td>
                      <details>
                        <summary>{o.nights.length} nights</summary>
                        {o.nights.map((n) => (
                          <Text key={n.night} size="xs">
                            {n.night}:{' '}
                            {nightKeys
                              .map(([k, l]) => `${l} ${fmtMoney(moneyOf(n, k))}`)
                              .join(' · ')}
                          </Text>
                        ))}
                      </details>
                    </Table.Td>
                    <Table.Td>
                      {can('booking.create') ? (
                        <Button
                          disabled={!o.bookable}
                          loading={hold.isRunning}
                          onClick={() => void onHold(o)}
                          aria-label={`Hold ${o.roomTypeName} ${o.ratePlanCode}`}
                        >
                          Hold
                        </Button>
                      ) : null}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      ) : null}
      {held ? <HoldPanel key={held.id} booking={held} /> : null}
    </Stack>
  );
}
