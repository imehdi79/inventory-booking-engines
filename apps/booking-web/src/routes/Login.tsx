import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, Text, Title } from '@mantine/core';
import { useNavigate } from 'react-router';
import { LoginAsSwitcher, notifyProblem, useIdempotentAction } from '@repo/ui';
import { call } from '../lib/api';
import { useSession } from '../lib/session';
import { ErrorBox, Loading } from '../components/States';

export function Component() {
  const users = useQuery({ queryKey: ['demo-users'], queryFn: () => call('demoUsers') });
  const setSession = useSession((s) => s.setSession);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState<string | null>(null);
  const login = useIdempotentAction((userId: string, key) =>
    call('demoLogin', { body: { userId }, key }),
  );

  async function select(userId: string): Promise<void> {
    setPending(userId);
    try {
      const res = await login.run(userId);
      qc.clear();
      setSession(res.token, res.user);
      await navigate('/');
    } catch (e) {
      notifyProblem(e);
    } finally {
      setPending(null);
    }
  }

  return (
    <Stack>
      <Title order={2}>Log in as…</Title>
      <Text c="dimmed" size="sm">
        Pick a demo user. Same screens, different permissions and different fields in the responses.
      </Text>
      {users.isPending ? <Loading /> : null}
      {users.isError ? <ErrorBox error={users.error} /> : null}
      {users.data ? (
        <LoginAsSwitcher
          loadingUserId={pending}
          onSelect={(id) => void select(id)}
          users={users.data.map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            orgName: u.orgName,
            role: u.roles.join(', '),
            can: u.can,
            cannot: u.cannot,
          }))}
        />
      ) : null}
    </Stack>
  );
}
