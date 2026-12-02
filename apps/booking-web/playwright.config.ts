import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:5174' },
  webServer: {
    command: 'pnpm exec vite',
    url: 'http://localhost:5174',
    env: { VITE_USE_MOCKS: 'true' },
    reuseExistingServer: false,
  },
});
