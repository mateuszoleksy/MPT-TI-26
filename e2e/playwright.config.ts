import { defineConfig, devices } from '@playwright/test';

// Read-only checks of a running app. Defaults to production, E2E_BASE_URL points it elsewhere
// (e.g. http://localhost:8080 for the docker compose stack).
export default defineConfig({
  testDir: './deployed',
  timeout: 45_000,
  // The unfiltered offer list is a heavy query; more parallel tests slow down the real site
  workers: 2,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'https://promo-mpt26.denmarkeast.cloudapp.azure.com',
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // API checks don't depend on the screen, run them once
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testIgnore: 'scraper.spec.ts' },
  ],
});
