import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, redirect, RouterProvider } from 'react-router';
import { UiProvider } from '@repo/ui';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

const router = createBrowserRouter([
  { path: '/login', lazy: () => import('./routes/Login') },
  {
    path: '/',
    lazy: () => import('./routes/Layout'),
    children: [
      { index: true, loader: () => redirect('/stock') },
      { path: 'stock', lazy: () => import('./routes/Stock') },
      { path: 'items/:itemId', lazy: () => import('./routes/ItemDetail') },
      { path: 'operations', lazy: () => import('./routes/Operations') },
      { path: 'approvals', lazy: () => import('./routes/Approvals') },
      { path: 'valuation', lazy: () => import('./routes/Valuation') },
      { path: 'integrity', lazy: () => import('./routes/Integrity') },
      { path: 'race', lazy: () => import('./routes/Race') },
    ],
  },
]);

async function start(): Promise<void> {
  if (import.meta.env.VITE_USE_MOCKS === 'true') {
    const { worker } = await import('./mocks/browser');
    await worker.start({ quiet: true });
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
