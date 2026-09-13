import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const databaseDirectory = mkdtempSync(path.join(tmpdir(), 'training-log-e2e-'));

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './tests/e2e/results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    browserName: 'chromium',
    channel: 'chrome',
    viewport: { width: 390, height: 844 },
    timezoneId: 'America/Chicago',
    locale: 'en-US',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `node --import tsx src/db/init.ts && node_modules/.bin/next ${process.env.E2E_SERVER_MODE === 'production' ? 'start' : 'dev'} --hostname 127.0.0.1 --port 3100`,
    url: 'http://127.0.0.1:3100',
    reuseExistingServer: false,
    timeout: 120_000,
    env: { DATABASE_URL: '', DIRECT_URL: '', TRAINING_LOG_DB_PATH: path.join(databaseDirectory, 'acceptance.db'), TRAINING_LOG_NEXT_DIST_DIR: process.env.E2E_SERVER_MODE === 'production' ? '.next' : '.next-e2e', TRAINING_LOG_TEST_TODAY: '2026-09-07' },
  },
});
