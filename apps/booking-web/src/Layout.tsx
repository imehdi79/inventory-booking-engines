import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, Outlet, useLocation } from 'react-router';
import { AppShellLayout, type NavItem } from '@repo/ui';
import { call } from './lib/api';
import { useSession } from './lib/session';
import { Loading } from './components/States';

interface Gated extends NavItem {
  permission?: string;
}

export function Layout() {
  const { token, user, setUser, clear } = useSession();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const me = useQuery({
    queryKey: ['me', token],
    queryFn: () => call('me'),
    enabled: token !== null && user === null,
    retry: false,
  });

  useEffect(() => {
    if (me.data) setUser(me.data);
  }, [me.data, setUser]);
  useEffect(() => {
    if (me.isError) clear();
  }, [me.isError, clear]);

  if (!token && pathname !== '/login') return <Navigate to="/login" replace />;

  const agency = user?.orgKind === 'agency';
  const items: Gated[] = [
    { label: 'Home', to: '/' },
    { label: 'Search & book', to: '/search', permission: 'availability.search' },
    { label: 'Bookings', to: '/bookings', permission: 'booking.read' },
    { label: 'ARI calendar', to: '/ari', permission: 'ari.read' },
    {
      label: agency ? 'My allotments' : 'Contracts & allotments',
      to: '/contracts',
      permission: 'contract.read',
    },
    { label: 'Channel sync', to: '/channel', permission: 'channel.read' },
    { label: 'Race demo', to: '/race', permission: 'demo.race' },
    { label: 'Log in as…', to: '/login' },
  ];
  const nav = items.filter((i) => !i.permission || user?.permissions.includes(i.permission));

  return (
    <AppShellLayout
      appName="Booking Engine"
      nav={user ? nav : [{ label: 'Log in as…', to: '/login' }]}
      user={
        user
          ? {
              name: user.name,
              orgName: user.orgName,
              roleLabel: user.roles.map((r) => r.role).join(', '),
            }
          : null
      }
      onLogout={() => {
        clear();
        qc.clear();
      }}
    >
      {token && !user ? <Loading /> : <Outlet />}
    </AppShellLayout>
  );
}
