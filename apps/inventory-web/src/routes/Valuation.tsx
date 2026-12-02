import { Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { call } from '../lib/api';
import { dateTime, money } from '../lib/format';
import { Async } from '../lib/queries';

export function Component() {
  const q = useQuery({ queryKey: ['valuation'], queryFn: () => call(ep.valuation) });
  return (
    <Stack>
      <Title order={2}>Valuation</Title>
      <Async q={q}>
        {(v) => (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
              {v.warehouses.map((w) => (
                <Card withBorder key={w.warehouseId}>
                  <Text c="dimmed" size="sm">
                    {w.code}
                  </Text>
                  <Text fz="xl" fw={700}>
                    {money(w.value)}
                  </Text>
                </Card>
              ))}
              <Card withBorder>
                <Text c="dimmed" size="sm">
                  In transit
                </Text>
                <Text fz="xl" fw={700}>
                  {money(v.inTransit)}
                </Text>
              </Card>
            </SimpleGrid>
            <Group justify="space-between">
              <Text fw={700} fz="xl">
                Total {money(v.total)}
              </Text>
              <Text size="sm" c="dimmed">
                As of {dateTime(v.asOf)}
              </Text>
            </Group>
          </>
        )}
      </Async>
    </Stack>
  );
}
