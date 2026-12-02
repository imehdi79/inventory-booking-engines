import { defineConfig } from '@playwright/test';

// Own port so a dev server running against the real API is never reused by mistake.
const PORT = 5179;

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `vite --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    env: { VITE_USE_MOCKS: 'true' },
    reuseExistingServer: false,
  },
});
