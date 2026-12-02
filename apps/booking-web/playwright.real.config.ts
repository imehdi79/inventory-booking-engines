import { defineConfig } from '@playwright/test';

// Runs the e2e specs against the real API (VITE_USE_MOCKS unset): start Postgres, the API and
// `pnpm dev` first. Screenshot specs (*.real.ts) only run here.
export default defineConfig({
  testDir: 'e2e',
  testMatch: ['**/*.spec.ts', '**/*.real.ts'],
  timeout: 60_000,
  use: { baseURL: 'http://localhost:5174' },
  webServer: {
    command: 'vite --port 5174 --strictPort',
    url: 'http://localhost:5174',
    reuseExistingServer: true,
  },
});
