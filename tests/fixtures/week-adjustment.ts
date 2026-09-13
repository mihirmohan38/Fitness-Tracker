import { test as base, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { TodayResponse, TrainingBlock } from '../../src/lib/contracts';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A fresh process AND database per scenario: other acceptance tests deliberately
// record evidence on these same dates. Never inherit the live Postgres URL.
export const test = base.extend<{ isolatedOrigin: string; consoleEvidence: void }>({
  consoleEvidence: [async ({ page }, provide, testInfo) => {
    const messages: string[] = [];
    const exceptions: string[] = [];
    page.on('console', message => { if (message.type() === 'error') messages.push(message.text()); });
    page.on('pageerror', error => exceptions.push(error.message));
    await provide();
    // Expected 409/404/503 scenarios can produce browser resource-error logs;
    // retain every console entry for independent review, never silently drop it.
    await testInfo.attach('browser-errors.json', { body: JSON.stringify({ messages, exceptions }, null, 2), contentType: 'application/json' });
    expect(exceptions, 'Uncaught browser exceptions').toEqual([]);
  }, { auto: true }],
  isolatedOrigin: [async ({}, provide, testInfo) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'training-week-qa-'));
    const reservation = createServer();
    await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
    const address = reservation.address();
    if (!address || typeof address === 'string') throw new Error('No disposable QA port');
    const port = address.port;
    await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
    const origin = `http://127.0.0.1:${port}`;
    const databasePath = path.join(directory, 'acceptance.db');
    const isolatedEnvironment = { ...process.env, DATABASE_URL: '', TRAINING_LOG_DB_PATH: databasePath, TRAINING_LOG_TEST_TODAY: '2026-09-07' };
    const initializer = spawn(process.execPath, ['--import', 'tsx', path.resolve('src/db/init.ts')], {
      cwd: process.cwd(),
      env: isolatedEnvironment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let initializationOutput = '';
    initializer.stdout.on('data', data => { initializationOutput += data.toString(); });
    initializer.stderr.on('data', data => { initializationOutput += data.toString(); });
    await new Promise<void>((resolve, reject) => {
      initializer.once('error', reject);
      initializer.once('exit', code => code === 0 ? resolve() : reject(new Error(`Database initialization failed (${code}): ${initializationOutput}`)));
    });
    const child = spawn(process.execPath, [path.resolve('node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: process.cwd(),
      env: isolatedEnvironment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', data => { output += data.toString(); });
    child.stderr.on('data', data => { output += data.toString(); });
    try {
      await expect.poll(async () => {
        if (child.exitCode !== null) throw new Error(`QA server exited: ${output}`);
        try { return (await fetch(`${origin}/api/week-adjustments?weekStart=2026-09-06`)).status; } catch { return 0; }
      }, { timeout: 60_000, message: 'Disposable production QA server is ready' }).toBe(200);
      await provide(origin);
    } finally {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise<void>(resolve => {
          const timeout = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
          child.once('exit', () => { clearTimeout(timeout); resolve(); });
        });
      }
      await testInfo.attach('isolated-server.log', { body: output, contentType: 'text/plain' });
    }
  }, { timeout: 90_000 }],
  baseURL: async ({ isolatedOrigin }, provide) => { await provide(isolatedOrigin); },
});

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-07T15:00:00Z') });
  await page.clock.pauseAt(new Date('2026-09-07T15:00:00Z'));
});

export { expect };

export function allBlocks(day: TodayResponse): TrainingBlock[] {
  return [day.mainBlock, ...day.laterBlocks, ...day.optionalBlocks, ...day.completedBlocks]
    .filter((block): block is TrainingBlock => Boolean(block));
}
export async function readDay(request: APIRequestContext, date: string): Promise<TodayResponse> {
  const response = await request.get(`/api/today?date=${date}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
export async function readBlock(request: APIRequestContext, date: string, key: string) {
  const block = allBlocks(await readDay(request, date)).find(entry => entry.blockKey === key);
  expect(block, `Expected ${key} on ${date}`).toBeDefined();
  return block!;
}
export async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}
export async function expectCoreControlVisible(locator: Locator) {
  await expect(locator).toBeVisible();
  const geometry = await locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return { width: rect.width, height: rect.height, fits: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth, clear: Boolean(hit && (hit === element || element.contains(hit))) };
  });
  expect(geometry.fits, 'Core action fits without scrolling').toBe(true);
  expect(geometry.clear, 'Core action is not obscured').toBe(true);
  expect(geometry.width).toBeGreaterThanOrEqual(44);
  expect(geometry.height).toBeGreaterThanOrEqual(44);
}
