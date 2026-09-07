import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { chooseWorkoutExercise, expectCoreControlVisible, expectNoHorizontalOverflow, freezeClock, openTrainingDay, readBlock } from '../fixtures/training';

type TimerSnapshot = {
  index: number; phase: 'hold' | 'prep' | 'done'; running: boolean;
  remainingMs: number; elapsedMs: number; completed: number[]; skipped: number[];
};
const screenshots = '.gstack/qa-reports/screenshots';

async function saved(request: APIRequestContext, date: string) {
  const block = await readBlock(request, date, 'flexibility');
  const activity = block.actual.activities[0];
  return { block, activity, timer: activity?.details.timer as unknown as TimerSnapshot | undefined };
}

async function start(page: Page, request: APIRequestContext, date: string) {
  await openTrainingDay(page, date);
  await page.getByRole('button', { name: 'Start Flexibility', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText('00:30');
  await expect(page.getByRole('status')).toHaveText('Hold');
  await expect.poll(async () => (await saved(request, date)).timer?.running).toBe(true);
}

async function expectPaused(page: Page, time: string, phase = 'Hold') {
  await expect(page.getByRole('status')).toHaveText(`Paused · ${phase}`);
  await expect(page.getByRole('timer')).toHaveText(time);
  await expectCoreControlVisible(page.getByRole('button', { name: 'Resume', exact: true }));
  await expectNoHorizontalOverflow(page);
}

async function expectDurablePause(request: APIRequestContext, date: string, remainingMs: number, elapsedMs: number, completed: number[] = []) {
  await expect.poll(async () => (await saved(request, date)).timer).toMatchObject({ running: false, remainingMs, elapsedMs, completed, skipped: [] });
  const result = await saved(request, date);
  expect(result.block.status).toBe('in_progress');
  expect(result.block.completedAt).toBeNull();
  expect(result.activity.durationSeconds).toBe(Math.round(elapsedMs / 1000));
  expect(result.activity.completedAt).toBeNull();
  expect(result.block.actual.activities).toHaveLength(1);
}

// Exercise browser lifecycle handlers deterministically. Physical iOS lock/process
// suspension is a separate device check, not something this synthetic event proves.
async function visibility(page: Page, hidden: boolean) {
  await page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value ? 'hidden' : 'visible' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('leaving an active hold pauses it; Continue and reload require explicit Resume without away-time credit', async ({ page, request }) => {
  const date = '2026-10-01';
  await start(page, request, date);
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('timer')).toHaveText('00:20');
  await page.screenshot({ path: `${screenshots}/stretch-lifecycle-before-leaving-hold.png` });
  await page.getByRole('button', { name: 'Pause and return to Today', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  await expectDurablePause(request, date, 20_000, 10_000);
  await page.clock.fastForward(120_000);
  await expectDurablePause(request, date, 20_000, 10_000);
  await page.getByRole('button', { name: 'Continue Flexibility', exact: true }).click();
  await expectPaused(page, '00:20');
  await page.clock.fastForward(60_000);
  await expectPaused(page, '00:20');
  await page.reload();
  await expectPaused(page, '00:20');
  await page.screenshot({ path: `${screenshots}/stretch-lifecycle-after-return-paused-hold.png` });
  await expectDurablePause(request, date, 20_000, 10_000);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.fastForward(20_000);
  await expect(page.getByRole('status')).toHaveText('Rest and prepare');
  await expect(page.getByRole('timer')).toHaveText('00:15');
  await page.clock.fastForward(15_000);
  await expect(page.getByRole('status')).toHaveText('Hold');
  await expect(page.getByRole('timer')).toHaveText('00:30');
  await expect.poll(async () => (await saved(request, date)).activity.durationSeconds).toBe(45);
  expect((await saved(request, date)).timer?.completed).toEqual([0]);
});

test('leaving during preparation preserves the remaining prep and only completed hold evidence', async ({ page, request }) => {
  const date = '2026-10-02';
  await start(page, request, date);
  await page.clock.fastForward(35_000);
  await expect(page.getByRole('status')).toHaveText('Rest and prepare');
  await expect(page.getByRole('timer')).toHaveText('00:10');
  await page.getByRole('button', { name: 'Pause and return to Today', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  await page.clock.fastForward(900_000);
  await page.getByRole('button', { name: 'Continue Flexibility', exact: true }).click();
  await expectPaused(page, '00:10', 'Rest and prepare');
  await expectDurablePause(request, date, 10_000, 35_000, [0]);
  await page.screenshot({ path: `${screenshots}/stretch-lifecycle-after-return-paused-prep.png` });
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('status')).toHaveText('Hold');
  await expect(page.getByText('Hold 2 of 16 · Round 1 of 2', { exact: true })).toBeVisible();
});

test('browser Back and full-document route departure both persist a pause without the dedicated control', async ({ page, request }) => {
  const date = '2026-10-03';
  await start(page, request, date);
  await page.clock.fastForward(7_000);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Continue Flexibility', exact: true })).toBeVisible();
  await expectDurablePause(request, date, 23_000, 7_000);
  await page.clock.fastForward(120_000);
  await page.goForward();
  await expectPaused(page, '00:23');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.fastForward(3_000);
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
  await expectDurablePause(request, date, 20_000, 10_000);
  await page.clock.fastForward(120_000);
  await page.goto(`/flexibility/${date}_flexibility`);
  await expectPaused(page, '00:20');
  await expectDurablePause(request, date, 20_000, 10_000);
});

test('hidden, duplicate pagehide, and visible signals freeze evidence until explicit Resume', async ({ page, request }) => {
  const date = '2026-10-04';
  await start(page, request, date);
  await page.clock.fastForward(12_000);
  await visibility(page, true);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  await expectPaused(page, '00:18');
  await expectDurablePause(request, date, 18_000, 12_000);
  await page.clock.fastForward(900_000);
  await visibility(page, false);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expectPaused(page, '00:18');
  await expectDurablePause(request, date, 18_000, 12_000);
  await page.screenshot({ path: `${screenshots}/stretch-lifecycle-after-hidden-paused.png` });
  await page.reload();
  await expectPaused(page, '00:18');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.fastForward(18_000);
  await expect(page.getByRole('status')).toHaveText('Rest and prepare');
  await expect.poll(async () => (await saved(request, date)).activity.durationSeconds).toBe(30);
  expect((await saved(request, date)).timer?.completed).toEqual([0]);
});

test('stale durable running snapshot restores conservatively paused even with a legacy resume URL', async ({ page, request }) => {
  const date = '2026-10-06';
  await freezeClock(page);
  const block = await readBlock(request, date, 'flexibility');
  expect((await request.post(`/api/blocks/${block.id}`, { data: { action: 'start' } })).ok()).toBeTruthy();
  const checkpoint = Date.now() - 1_000_000;
  const seeded = await request.post('/api/activities', { data: {
    blockId: block.id, activityKey: block.prescription.activities[0].key,
    status: 'in_progress', durationSeconds: 13, completed: false,
    details: { timer: { index: 0, phase: 'hold', running: true, endsAt: checkpoint + 17_000, remainingMs: 17_000, updatedAt: checkpoint, elapsedMs: 13_000, completed: [], skipped: [] }, completedHolds: 0, skippedHolds: 0, totalHolds: 16, note: 'checkpoint fixture' },
  } });
  expect(seeded.ok(), await seeded.text()).toBeTruthy();
  await page.goto(`/flexibility/${date}_flexibility?resume=1`);
  await expectPaused(page, '00:17');
  await expectDurablePause(request, date, 17_000, 13_000);
  await page.clock.fastForward(900_000);
  await expectPaused(page, '00:17');
  await expectDurablePause(request, date, 17_000, 13_000);
  await page.screenshot({ path: `${screenshots}/stretch-lifecycle-stale-checkpoint-paused.png` });
});

test('workout elapsed and unpaused rest retain timestamp continuity; only next action records actual rest', async ({ page, request }) => {
  const date = '2026-10-12';
  await openTrainingDay(page, date);
  await page.getByRole('button', { name: 'Start Upper A', exact: true }).click();
  await chooseWorkoutExercise(page, 'Bench press');
  await page.getByRole('form', { name: 'Bench press set 1', exact: true }).getByRole('button', { name: 'Complete set 1', exact: true }).click();
  const rest = page.getByRole('complementary', { name: 'Rest timer' });
  await expect(rest.getByRole('timer')).toHaveText('02:00');
  await page.clock.fastForward(10_000);
  await page.getByRole('link', { name: 'Back to Today', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  await page.clock.fastForward(120_000);
  await page.getByRole('button', { name: 'Continue Upper A', exact: true }).click();
  await expect(rest.getByRole('timer')).toHaveText('+00:10');
  expect((await readBlock(request, date, 'upper_a')).actual.sets[0].restSeconds).toBeNull();
  await visibility(page, true);
  await page.clock.fastForward(10_000);
  await visibility(page, false);
  await page.reload();
  await expect(rest.getByRole('timer')).toHaveText('+00:20');
  const elapsed = await page.getByLabel('Workout elapsed time', { exact: true }).innerText();
  const [minutes, seconds] = elapsed.split(':').map(Number);
  expect(minutes * 60 + seconds).toBeGreaterThanOrEqual(139);
  expect(minutes * 60 + seconds).toBeLessThanOrEqual(141);
  expect((await readBlock(request, date, 'upper_a')).actual.sets[0].restSeconds).toBeNull();
  await page.screenshot({ path: `${screenshots}/stretch-lifecycle-workout-rest-regression.png` });
  await rest.getByRole('button', { name: 'Start next set', exact: true }).click();
  await expect.poll(async () => (await readBlock(request, date, 'upper_a')).actual.sets[0].restSeconds).toBe(140);
  await expect(page.getByRole('form', { name: 'Bench press set 2', exact: true })).toBeVisible();
});
