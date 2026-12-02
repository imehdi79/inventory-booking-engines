import { Badge, Group, Stack, Text, Title } from '@mantine/core';
import { TryThisPanel } from '@repo/ui';
import { useSession } from '../lib/session';

export function Component() {
  const user = useSession((s) => s.user);
  return (
    <Stack>
      <Title order={2}>Welcome{user ? `, ${user.name}` : ''}</Title>
      {user ? (
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            Permissions:
          </Text>
          {user.permissions.map((p) => (
            <Badge key={p} variant="outline" size="sm">
              {p}
            </Badge>
          ))}
        </Group>
      ) : null}
      <TryThisPanel
        storageKey="booking-web.try-this"
        steps={[
          {
            title: '1. Search as Alex',
            detail:
              'Log in as Alex, search Larkspur Quay for 2 nights from next Friday: sell prices only, and the Suite shows STOP_SELL.',
            to: '/search',
          },
          {
            title: '2. Hold and confirm with tok_timeout',
            detail:
              'Hold a Standard room, watch the countdown, confirm with tok_timeout: the UI retries with the same key and says "charged once".',
            to: '/search',
          },
          {
            title: '3. Compare roles on the booking',
            detail: 'Log in as Hana (net only), then Fiona (no money at all) and open the booking.',
            to: '/bookings',
          },
          {
            title: '4. Bulk stop-sell as Rafael',
            detail:
              'ARI calendar: bulk stop-sell Superior on weekends next month, then open Channel sync and watch the retries.',
            to: '/ari',
          },
          {
            title: '5. Race demo',
            detail: '50 holds for the last 5 rooms: exactly 5 green.',
            to: '/race',
          },
        ]}
      />
    </Stack>
  );
}
