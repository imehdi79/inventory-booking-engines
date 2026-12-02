import { Badge, Button, Card, Group, SimpleGrid, Stack, Text } from '@mantine/core';

export interface DemoUserCard {
  id: string;
  name: string;
  email: string;
  orgName: string;
  role: string;
  can: string;
  cannot: string;
}

export interface LoginAsSwitcherProps {
  users: DemoUserCard[];
  onSelect: (userId: string) => void;
  loadingUserId?: string | null;
}

export function LoginAsSwitcher({ users, onSelect, loadingUserId }: LoginAsSwitcherProps) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
      {users.map((u) => (
        <Card key={u.id} withBorder padding="sm">
          <Stack gap="xs">
            <Group justify="space-between" wrap="nowrap">
              <Text fw={600}>{u.name}</Text>
              <Badge variant="light">{u.role}</Badge>
            </Group>
            <Text size="xs" c="dimmed">
              {u.orgName} &middot; {u.email}
            </Text>
            <Text size="sm">
              <b>Can:</b> {u.can}
            </Text>
            <Text size="sm">
              <b>Cannot:</b> {u.cannot}
            </Text>
            <Button
              onClick={() => onSelect(u.id)}
              loading={loadingUserId === u.id}
              disabled={loadingUserId != null && loadingUserId !== u.id}
            >
              Log in as {u.name}
            </Button>
          </Stack>
        </Card>
      ))}
    </SimpleGrid>
  );
}
