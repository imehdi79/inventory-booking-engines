import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Progress,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { Link } from 'react-router';
import { ApiError, notifyProblem, useIdempotentAction } from '@repo/ui';
import type { Booking, PaymentToken } from '@repo/contracts';
import { call } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { useCountdown } from '../lib/useCountdown';

const HOLD_TTL_SECONDS = 600;

const TOKENS = [
  { value: 'tok_ok', label: 'tok_ok (charge succeeds)' },
  { value: 'tok_declined', label: 'tok_declined (402)' },
  { value: 'tok_timeout', label: 'tok_timeout (charged, then 504)' },
];

interface Outcome {
  booking: Booking;
  key: string;
  /** The first attempt timed out and the same key was retried. */
  retried: boolean;
}

export function HoldPanel({ booking }: { booking: Booking }) {
  const qc = useQueryClient();
  const seconds = useCountdown(booking.holdExpiresAt);
  const [token, setToken] = useState<PaymentToken>('tok_ok');
  const [notice, setNotice] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const lastKey = useRef('');

  const confirm = useIdempotentAction((t: PaymentToken, key) => {
    lastKey.current = key;
    return call('confirm', { params: { id: booking.id }, body: { paymentToken: t }, key });
  });

  async function onConfirm(): Promise<void> {
    setNotice(null);
    try {
      const b = await confirm.run(token);
      setOutcome({ booking: b, key: lastKey.current, retried: false });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PAYMENT_TIMEOUT') {
        setNotice(
          `504 PAYMENT_TIMEOUT: the provider did not answer. Retrying once with the same Idempotency-Key ${lastKey.current}…`,
        );
        try {
          const b = await confirm.retry();
          setOutcome({ booking: b, key: lastKey.current, retried: true });
        } catch (e2) {
          notifyProblem(e2);
        }
      } else {
        notifyProblem(e);
      }
    } finally {
      void qc.invalidateQueries({ queryKey: ['bookings'] });
    }
  }

  const expired = seconds === 0;
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const total = booking.sellTotal ?? booking.netTotal ?? booking.priceTotal;

  return (
    <Card withBorder aria-label="Hold">
      <Stack gap="sm">
        <Group justify="space-between">
          <Text fw={600}>
            Hold {booking.ref} · {booking.rooms} room(s) · {booking.checkIn} to {booking.checkOut}
          </Text>
          <Badge color={outcome ? 'green' : expired ? 'red' : 'yellow'}>
            {outcome ? 'confirmed' : expired ? 'expired' : 'held'}
          </Badge>
        </Group>
        {total ? <Text size="sm">Total: {fmtMoney(total)}</Text> : null}
        {outcome ? (
          <Alert color="green" title={outcome.retried ? 'Confirmed — charged once' : 'Confirmed'}>
            <Text size="sm">
              {outcome.retried
                ? `The retry with the same Idempotency-Key (${outcome.key}) found the charge the timed-out call had already made: one charge, one confirmation. `
                : null}
              Charge {outcome.booking.paymentChargeId ?? ''}.{' '}
              <Anchor component={Link} to={`/bookings/${outcome.booking.id}`}>
                Open booking
              </Anchor>
            </Text>
          </Alert>
        ) : (
          <>
            <Text size="sm" aria-live="off">
              Hold expires in{' '}
              <Text span fw={700} c={expired ? 'red' : seconds < 60 ? 'orange' : undefined}>
                {mm}:{ss}
              </Text>
            </Text>
            <Progress
              value={(seconds / HOLD_TTL_SECONDS) * 100}
              color={expired ? 'red' : 'indigo'}
              size="xs"
              aria-label="Hold time left"
            />
            {notice ? <Alert color="orange">{notice}</Alert> : null}
            <Group align="flex-end">
              <Select
                label="Payment token"
                data={TOKENS}
                value={token}
                allowDeselect={false}
                onChange={(v) => setToken((v as PaymentToken | null) ?? 'tok_ok')}
              />
              <Button
                onClick={() => void onConfirm()}
                loading={confirm.isRunning}
                disabled={expired}
              >
                Confirm booking
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Card>
  );
}
