import { useState } from 'react';
import { Container, Stack, Text, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate } from 'react-router';
import { inventoryEndpoints as ep } from '@repo/contracts';
import { LoginAsSwitcher, notifyProblem, TryThisPanel } from '@repo/ui';
import { call } from '../lib/api';
import { Async } from '../lib/queries';
import { useSession } from '../lib/session';
import { TRY_STEPS } from '../lib/trySteps';

export function Component() {
  const token = useSession((s) => s.token);
  const login = useSession((s) => s.login);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [loading, setLoading] = useState<string | null>(null);
  const users = useQuery({ queryKey: ['demo-users'], queryFn: () => call(ep.demoUsers) });

  if (token) return <Navigate to="/stock" replace />;

  const pick = async (userId: string) => {
    setLoading(userId);
    try {
      const res = await call(ep.demoLogin, { body: { userId } });
      qc.clear();
      login(res.token, res.user);
      await navigate('/stock');
    } catch (e) {
      notifyProblem(e);
    } finally {
      setLoading(null);
    }
  };

  return (
    <Container size="lg" py="xl">
      <Stack gap="lg">
        <div>
          <Title order={1}>Inventory Engine</Title>
          <Text c="dimmed">
            Open-source reference implementation of a stock ledger. Pick a demo user to log in as.
          </Text>
        </div>
        <Async q={users}>
          {(list) => (
            <LoginAsSwitcher
              loadingUserId={loading}
              onSelect={(id) => void pick(id)}
              users={list.map((u) => ({
                id: u.id,
                name: u.name,
                email: u.email,
                orgName: u.orgName,
                role: u.roles.join(', '),
                can: u.can,
                cannot: u.cannot,
              }))}
            />
          )}
        </Async>
        <TryThisPanel storageKey="inventory.try-this" steps={TRY_STEPS} />
      </Stack>
    </Container>
  );
}
