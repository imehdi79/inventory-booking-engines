import { useState } from 'react';
import { Alert, Button, Card, Group, NumberInput, Stack, Text, Title } from '@mantine/core';
import type { RaceResult } from '@repo/contracts';
import { notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from '../lib/api';
import { NoPermission } from '../components/States';
import { useCan } from '../lib/session';

export function Component() {
  const can = useCan();
  const [attempts, setAttempts] = useState<number | string>(50);
  const [rooms, setRooms] = useState<number | string>(5);
  const [result, setResult] = useState<RaceResult | null>(null);
  // not idempotent (CONTRACT 5.8), but the hook gives one key per click anyway
  const race = useIdempotentAction((v: { attempts: number; rooms: number }, key) =>
    call('race', { body: v, key }),
  );

  if (!can('demo.race')) return <NoPermission />;

  async function run(): Promise<void> {
    try {
      setResult(null);
      setResult(await race.run({ attempts: Number(attempts), rooms: Number(rooms) }));
    } catch (e) {
      notifyProblem(e);
    }
  }

  const ok = result ? result.succeeded === result.expected : false;
  return (
    <Stack>
      <Title order={2}>Race demo</Title>
      <Text size="sm" c="dimmed">
        Fires concurrent single-room holds, each on its own database connection, at a sandbox room
        type with a fixed number of rooms. Exactly that many may win.
      </Text>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <Group align="flex-end">
          <NumberInput
            label="Attempts (1 to 100)"
            min={1}
            max={100}
            value={attempts}
            onChange={setAttempts}
          />
          <NumberInput label="Rooms (1 to 20)" min={1} max={20} value={rooms} onChange={setRooms} />
          <Button type="submit" loading={race.isRunning}>
            Run race
          </Button>
        </Group>
      </form>
      {result ? (
        <Card withBorder>
          <Stack>
            <Alert color={ok ? 'green' : 'red'} title={ok ? 'No overbooking' : 'Mismatch'}>
              {result.succeeded} succeeded, expected {result.expected} out of{' '}
              {result.attempts.length} attempts.
            </Alert>
            <Group gap={6} role="list" aria-label="Attempts">
              {result.attempts.map((a) => (
                <div
                  key={a.n}
                  role="listitem"
                  title={`#${a.n} ${a.ok ? 'held' : (a.code ?? 'failed')} in ${Math.round(a.latencyMs)} ms`}
                  aria-label={`Attempt ${a.n}: ${a.ok ? 'success' : (a.code ?? 'failed')}`}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 12,
                    color: 'white',
                    background: a.ok
                      ? 'var(--mantine-color-green-7)'
                      : 'var(--mantine-color-gray-6)',
                  }}
                >
                  {a.ok ? '✓' : '·'}
                </div>
              ))}
            </Group>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}
