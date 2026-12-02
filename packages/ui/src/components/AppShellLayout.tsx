import type { ReactNode } from 'react';
import {
  ActionIcon,
  AppShell,
  Badge,
  Burger,
  Button,
  Group,
  NavLink as MantineNavLink,
  Text,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { NavLink } from 'react-router';

export interface NavItem {
  label: string;
  to: string;
  icon?: ReactNode;
}

export interface AppShellLayoutProps {
  appName: string;
  nav: NavItem[];
  user?: { name: string; orgName: string; roleLabel: string } | null;
  onLogout?: () => void;
  children: ReactNode;
}

export function AppShellLayout({ appName, nav, user, onLogout, children }: AppShellLayoutProps) {
  const [opened, { toggle }] = useDisclosure();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');

  return (
    <AppShell
      header={{ height: 84 }}
      navbar={{ width: 220, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h={44} px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Burger
              opened={opened}
              onClick={toggle}
              hiddenFrom="sm"
              size="sm"
              aria-label="Toggle navigation"
            />
            <Text fw={700}>{appName}</Text>
          </Group>
          <Group gap="sm" wrap="nowrap">
            {user ? (
              <Group gap="xs" wrap="nowrap">
                <Text size="sm">{user.name}</Text>
                <Badge variant="light">{user.roleLabel}</Badge>
                <Text size="xs" c="dimmed" visibleFrom="sm">
                  {user.orgName}
                </Text>
              </Group>
            ) : null}
            <ActionIcon
              variant="default"
              aria-label="Toggle dark mode"
              onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}
            >
              {scheme === 'dark' ? '☀' : '☾'}
            </ActionIcon>
            {onLogout && user ? (
              <Button variant="default" onClick={onLogout}>
                Log out
              </Button>
            ) : null}
          </Group>
        </Group>
        <Group h={40} px="md" justify="center" bg="yellow.1" c="dark.9">
          <Text size="xs" role="note">
            Demo data resets nightly at 03:00 UTC
          </Text>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="xs">
        {nav.map((item) => (
          <NavLink key={item.to} to={item.to} style={{ textDecoration: 'none' }}>
            {({ isActive }) => (
              <MantineNavLink
                component="span"
                label={item.label}
                leftSection={item.icon}
                active={isActive}
              />
            )}
          </NavLink>
        ))}
      </AppShell.Navbar>
      <AppShell.Main>{children}</AppShell.Main>
    </AppShell>
  );
}
