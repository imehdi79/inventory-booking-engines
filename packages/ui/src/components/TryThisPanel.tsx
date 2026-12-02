import { useEffect, useState } from 'react';
import { Anchor, Card, Checkbox, Progress, Stack, Text } from '@mantine/core';
import { Link } from 'react-router';

export interface TryThisStep {
  title: string;
  detail: string;
  to?: string;
}

export interface TryThisPanelProps {
  storageKey: string;
  steps: TryThisStep[];
}

function load(key: string): boolean[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(Boolean) : [];
  } catch {
    return [];
  }
}

export function TryThisPanel({ storageKey, steps }: TryThisPanelProps) {
  const [done, setDone] = useState<boolean[]>(() => load(storageKey));

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(done));
    } catch {
      // storage unavailable (private mode, quota): progress is just not remembered
    }
  }, [storageKey, done]);

  const count = steps.filter((_, i) => done[i]).length;
  const toggle = (i: number) =>
    setDone((prev) => steps.map((_, idx) => (idx === i ? !prev[idx] : Boolean(prev[idx]))));

  return (
    <Card withBorder padding="sm">
      <Stack gap="xs">
        <Text fw={600}>
          Try this ({count}/{steps.length})
        </Text>
        <Progress
          value={steps.length ? (count / steps.length) * 100 : 0}
          size="xs"
          aria-label="Progress"
        />
        {steps.map((s, i) => (
          <Checkbox
            key={s.title}
            checked={Boolean(done[i])}
            onChange={() => toggle(i)}
            label={
              <>
                <Text span fw={500}>
                  {s.title}
                </Text>
                {s.to ? (
                  <>
                    {' '}
                    <Anchor component={Link} to={s.to} size="xs">
                      open
                    </Anchor>
                  </>
                ) : null}
              </>
            }
            description={s.detail}
          />
        ))}
      </Stack>
    </Card>
  );
}
