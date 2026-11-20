import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45000,
  expect: { timeout: 20000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5173', headless: true, screenshot: 'only-on-failure', launchOptions: { timeout: 15000 } },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    ...(process.env.TEST_EDGE === '1' ? [{ name: 'edge', use: { channel: 'msedge' as const } }] : []),
  ],
  webServer: { command: 'npm run dev -- --port 5173', url: 'http://127.0.0.1:5173', reuseExistingServer: true },
});
