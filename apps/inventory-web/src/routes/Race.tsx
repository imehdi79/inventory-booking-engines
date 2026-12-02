import { useState } from 'react';
import { Button, Card, Group, NumberInput, Stack, Text, Title } from '@mantine/core';
import { inventoryEndpoints as ep, type RaceResult } from '@repo/contracts';
import { notifyProblem } from '@repo/ui';
import { call } from '../lib/api';

export function Component() {
  const [attempts, setAttempts] = useState<number | string>(50);
  const [units, setUnits] = useState<number | string>(10);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RaceResult | null>(null);

  const run = async () => {
    setRunning(true);
    try {
      // not idempotent by contract: no Idempotency-Key needed
      setResult(
        await call(ep.race, {
          body: { attempts: Number(attempts) || 1, units: Number(units) || 1 },
        }),
      );
    } catch (e) {
      notifyProblem(e);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Stack>
      <Title order={2}>Race demo</Title>
      <Text c="dimmed">
        Fires concurrent issues at a sandbox item holding only the given units. Each dot is one
        attempt. Exactly as many succeed as there are units.
      </Text>
      <Card withBorder>
        <Group align="flex-end">
          <NumberInput
            label="Attempts (1-100)"
            min={1}
            max={100}
            allowDecimal={false}
            value={attempts}
            onChange={setAttempts}
          />
          <NumberInput
            label="Units in stock (1-50)"
            min={1}
            max={50}
            allowDecimal={false}
            value={units}
            onChange={setUnits}
          />
          <Button loading={running} onClick={() => void run()}>
            Run race
          </Button>
        </Group>
      </Card>
      {result ? (
        <Card withBorder>
          <Stack>
            <Group gap={6} role="list" aria-label="Attempts">
              {result.attempts.map((a) => (
                <span
                  key={a.n}
                  role="listitem"
                  data-testid="dot"
                  data-ok={a.ok}
                  title={`#${a.n}: ${a.ok ? 'ok' : (a.code ?? 'failed')}, ${Math.round(a.latencyMs)} ms`}
                  aria-label={`Attempt ${a.n}: ${a.ok ? 'succeeded' : 'rejected'}`}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: '50%',
                    background: a.ok
                      ? 'var(--mantine-color-green-6)'
                      : 'var(--mantine-color-red-6)',
                  }}
                />
              ))}
            </Group>
            <Text role="status" fw={600}>
              {result.succeeded} succeeded, expected {result.expected}
              {result.succeeded === result.expected ? ' (match)' : ' (MISMATCH)'}
            </Text>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}
