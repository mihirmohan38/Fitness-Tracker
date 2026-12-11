import { expect, test, type APIRequestContext, type ConsoleMessage, type Locator, type Page } from '@playwright/test';
import type { TodayResponse, TrainingBlock } from '../../src/lib/contracts';

export const monday = '2026-09-07';
export const friday = '2026-09-11';

const browserErrors = new WeakMap<Page, string[]>();
const expectedConsoleErrors = new WeakMap<Page, (message: ConsoleMessage) => boolean>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !expectedConsoleErrors.get(page)?.(message)) errors.push(message.text()); });
});

/** For a test that fails a request on purpose: the browser logs that response as a console error. Page errors still fail. */
export function expectConsoleErrors(page: Page, expected: (message: ConsoleMessage) => boolean) {
  expectedConsoleErrors.set(page, expected);
}
test.afterEach(async ({ page }) => {
  expect(browserErrors.get(page) ?? [], 'Browser console and page errors').toEqual([]);
});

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
  const found = allBlocks(await readDay(request, date)).find(block => block.blockKey === key);
  expect(found, `Expected ${key} on ${date}`).toBeDefined();
  return found!;
}

export async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
}

export async function expectCoreControlVisible(locator: Locator) {
  await expect(locator).toBeVisible();
  const geometry = await locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      width: rect.width, height: rect.height,
      inViewport: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth,
      unobscured: Boolean(hit && (hit === element || element.contains(hit))),
    };
  });
  expect(geometry.inViewport, 'Core action must fit without scrolling').toBe(true);
  expect(geometry.unobscured, 'Core action must not be covered by a footer').toBe(true);
  expect(geometry.width).toBeGreaterThanOrEqual(44);
  expect(geometry.height).toBeGreaterThanOrEqual(44);
}

export async function chooseWorkoutExercise(page: Page, name: string) {
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Workout details', exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Go to ${name}`, exact: true }).click();
}

export async function freezeClock(page: Page) {
  // Keep browser and server timestamps aligned; choose fixture dates through the UI.
  const when = new Date();
  await page.clock.install({ time: when });
  await page.clock.pauseAt(when);
}

export async function openTrainingDay(page: Page, date: string) {
  await freezeClock(page);
  // Fixture setup uses the supported date URL. Week-strip interactions are
  // exercised independently instead of coupling every scenario to navigation.
  await page.goto(`/?date=${date}`);
}
