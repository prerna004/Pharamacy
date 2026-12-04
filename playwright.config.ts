import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  use: {
    baseURL: 'http://127.0.0.1:4099',
    channel: 'chrome',
    headless: true,
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'node server/dist/index.js',
    url: 'http://127.0.0.1:4099/api/v1/health',
    reuseExistingServer: false,
    env: {
      PORT: '4099',
      SQLITE_PATH: './data/e2e_test.db',
      NODE_ENV: 'test',
    },
  },
});
