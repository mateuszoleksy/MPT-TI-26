import { defineConfig, devices } from '@playwright/test';

// Login flows create accounts, so they never run against production. Playwright starts the API
// and the web app here; PostgreSQL must already be running (locally: docker compose up -d db).
const db = process.env.E2E_DATABASE_URL ?? 'postgres://promo:promo@localhost:5432/promo';
const apiPort = 3100;
const webPort = 5180;

export default defineConfig({
  testDir: './auth',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${webPort}`,
    locale: 'pl-PL',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: [
    {
      // No --watch here (dev:api has it): a restart mid-test drops requests
      command:
        'npm run build -w @promo/shared && npm run db:migrate && node --import tsx apps/api/src/index.ts',
      cwd: '..',
      url: `http://localhost:${apiPort}/api/health`,
      env: {
        DATABASE_URL: db,
        API_PORT: String(apiPort),
        AUTH_SESSION_SECRET: 'e2e-session-secret-not-for-production',
        AUTH_COOKIE_SECURE: 'false',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `npm run dev -w @promo/web -- --port ${webPort} --strictPort`,
      cwd: '..',
      url: `http://localhost:${webPort}`,
      env: { API_URL: `http://localhost:${apiPort}`, VITE_AUTH_MOCK: 'false' },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
