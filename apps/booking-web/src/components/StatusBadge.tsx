import { Badge } from '@mantine/core';

const COLORS: Record<string, string> = {
  held: 'yellow',
  confirmed: 'green',
  cancelled: 'gray',
  expired: 'red',
  pending: 'yellow',
  delivered: 'green',
  dead: 'red',
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge color={COLORS[status] ?? 'gray'}>{status}</Badge>;
}
