import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

function resolveBrowserChannel(): 'chrome' | 'msedge' | undefined {
  if (process.env.PW_CHANNEL === 'chrome' || process.env.PW_CHANNEL === 'msedge') {
    return process.env.PW_CHANNEL;
  }
  const chromePaths = [
    process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe` : '',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  if (chromePaths.some((p) => fs.existsSync(p))) return 'chrome';
  if (fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')) return 'msedge';
  return undefined;
}

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  use: {
    baseURL: 'http://127.0.0.1:4099',
    channel: resolveBrowserChannel(),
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
