import { notifications } from '@mantine/notifications';
import { ApiError } from './client.js';

export function notifyProblem(err: unknown): void {
  if (err instanceof ApiError) {
    notifications.show({
      color: 'red',
      title: err.problem.title,
      message: `${err.problem.detail ?? err.message} (${err.code})`,
    });
  } else {
    notifications.show({
      color: 'red',
      title: 'Unexpected error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
