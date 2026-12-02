import { useEffect } from 'react';
import { Alert, Button, Center, Loader, Stack } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, Outlet, useNavigate, useRouteError } from 'react-router';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { AppShellLayout, type NavItem } from '@repo/ui';
import { call } from '../lib/api';
import { useSession } from '../lib/session';

const NAV: (NavItem & { any: string[] })[] = [
  { label: 'Stock', to: '/stock', any: ['stock.read'] },
  {
    label: 'Operations',
    to: '/operations',
    any: [
      'stock.receive',
      'stock.issue',
      'transfer.ship',
      'transfer.receive',
      'stock.adjust.request',
    ],
  },
  { label: 'Approvals', to: '/approvals', any: ['stock.adjust.approve'] },
  { label: 'Valuation', to: '/valuation', any: ['valuation.read'] },
  { label: 'Integrity', to: '/integrity', any: ['integrity.read'] },
  { label: 'Race demo', to: '/race', any: ['demo.race'] },
];

export function ErrorBoundary() {
  const err = useRouteError();
  return (
    <Alert color="red" title="Something went wrong" m="md">
      {err instanceof Error ? err.message : 'Unknown error'}
    </Alert>
  );
}

export function Component() {
  const { token, me, setMe, clear } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['me', token],
    queryFn: () => call(ep.me),
    enabled: token !== null && me === null,
  });
  useEffect(() => {
    if (q.data) setMe(q.data);
  }, [q.data, setMe]);

  if (!token) return <Navigate to="/login" replace />;

  const logout = () => {
    clear();
    qc.clear();
    void navigate('/login');
  };

  if (!me) {
    return (
      <Center h="60vh">
        {q.isError ? (
          <Stack align="center">
            <Alert color="red" title="Could not load your profile">
              {q.error.message}
            </Alert>
            <Button onClick={logout}>Back to log in</Button>
          </Stack>
        ) : (
          <Loader aria-label="Loading" />
        )}
      </Center>
    );
  }

  const nav = NAV.filter((n) => n.any.some((p) => me.permissions.includes(p)));
  return (
    <AppShellLayout
      appName="Inventory Engine"
      nav={nav}
      user={{
        name: me.name,
        orgName: me.orgName,
        roleLabel: me.roles.map((r) => r.role).join(', '),
      }}
      onLogout={logout}
    >
      <Outlet />
    </AppShellLayout>
  );
}
