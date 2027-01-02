import { defineConfig, devices } from '@playwright/test';
import { BASE } from './site/address';

/** The published app in browsers against the functions of supabase/migrations in a real PostgreSQL. Apart from the other browser tests, since it needs programs of its own. */
export default defineConfig({
  testDir: 'tests/backend/devices',
  globalSetup: './tests/backend/devices/setup.ts',
  fullyParallel: true,
  workers: 3,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:4175${BASE}app/`, trace: 'retain-on-failure' },
  webServer: { command: 'npm run build:app && npx vite preview --port 4175 --strictPort --host 127.0.0.1', url: `http://127.0.0.1:4175${BASE}app/`, reuseExistingServer: false, timeout: 120_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 15'] } },
  ],
});
