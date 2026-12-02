import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { UiProvider } from '@repo/ui';
import { Layout } from './Layout';
import { ErrorBox } from './components/States';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <ErrorBox error={new Error('Page failed to load')} />,
    children: [
      { path: '/', lazy: () => import('./routes/Home') },
      { path: '/login', lazy: () => import('./routes/Login') },
      { path: '/search', lazy: () => import('./routes/Search') },
      { path: '/bookings', lazy: () => import('./routes/Bookings') },
      { path: '/bookings/:id', lazy: () => import('./routes/BookingDetail') },
      { path: '/ari', lazy: () => import('./routes/Ari') },
      { path: '/contracts', lazy: () => import('./routes/Contracts') },
      { path: '/channel', lazy: () => import('./routes/Channel') },
      { path: '/race', lazy: () => import('./routes/Race') },
    ],
  },
]);

async function start(): Promise<void> {
  if (import.meta.env.VITE_USE_MOCKS === 'true') {
    const { worker } = await import('./mocks/browser');
    await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
  }
  const root = document.getElementById('root');
  if (!root) throw new Error('#root not found');
  createRoot(root).render(
    <StrictMode>
      <UiProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </UiProvider>
    </StrictMode>,
  );
}

void start();
