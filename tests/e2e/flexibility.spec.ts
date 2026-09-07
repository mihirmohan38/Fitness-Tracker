import { test, expect } from '@playwright/test';
import { expectNoHorizontalOverflow, openTrainingDay, readBlock } from '../fixtures/training';

const holds = [
  ['Pancake stretch', null],
  ['Pigeon stretch', 'Left side'],
  ['Pigeon stretch', 'Right side'],
  ['Wall quad stretch', 'Left side'],
  ['Wall quad stretch', 'Right side'],
  ['Chest stretch', null],
  ['Lat stretch', null],
  ['Wall angel stretch', null],
] as const;

test('two complete flexibility rounds auto-progress in 705 seconds without final prep', async ({ page, request }) => {
  const date = '2026-09-08';
  await openTrainingDay(page, date);
  await page.getByRole('button', { name: 'Start Flexibility', exact: true }).click();
  await expect(page).toHaveURL(/\/flexibility\/2026-09-08_flexibility/);
  for (let index = 0; index < 16; index++) {
    const [name, side] = holds[index % holds.length];
    await expect(page.getByRole('status')).toHaveText('Hold');
    await expect(page.getByText(`Hold ${index + 1} of 16 · Round ${Math.floor(index / 8) + 1} of 2`, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    if (side) await expect(page.getByText(side, { exact: true })).toBeVisible();
    await expect(page.getByRole('timer')).toHaveText('00:30');
    await page.clock.fastForward(30_000);
    if (index < 15) {
      await expect(page.getByRole('status')).toHaveText('Rest and prepare');
      await expect(page.getByRole('timer')).toHaveText('00:15');
      await page.clock.fastForward(15_000);
    }
  }
  await expect(page.getByRole('status')).toHaveText('Routine complete');
  await expect(page.getByText('Your routine is recorded.', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const completed = await readBlock(request, date, 'flexibility');
  expect(completed.status).toBe('complete');
  expect(completed.actual.activities[0]).toMatchObject({ durationSeconds: 705, details: { completedHolds: 16, skippedHolds: 0, totalHolds: 16 } });
  await page.getByRole('link', { name: 'Back to Today', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
});

test('hold and prep pause, Previous, Skip and early finish preserve truthful partial work', async ({ page, request }) => {
  const date = '2026-09-09';
  await openTrainingDay(page, date);
  await expect(page.getByRole('button', { name: 'Start Knee check-in from Tuesday speed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start Flexibility', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText('00:30');
  await page.clock.fastForward(10_000);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('status')).toHaveText('Paused · Hold');
  await expect(page.getByRole('timer')).toHaveText('00:20');
  await page.getByRole('button', { name: 'Pause and return to Today', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  await page.getByRole('button', { name: 'Continue Flexibility', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('00:20');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.fastForward(20_000);
  await expect(page.getByRole('status')).toHaveText('Rest and prepare');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('timer')).toHaveText('00:15');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.fastForward(15_000);
  await expect(page.getByRole('heading', { name: 'Pigeon stretch', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pancake stretch', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Rest and prepare');
  await expect(page.getByRole('timer')).toHaveText('00:15');
  await page.clock.fastForward(15_000);
  await expect(page.getByRole('status')).toHaveText('Hold');
  await expect(page.getByText('Left side', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End early', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('0 of 16 holds complete');
  expect((await readBlock(request, date, 'flexibility')).status).toBe('in_progress');
  await page.getByRole('button', { name: 'Finish as partial', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  const partial = await readBlock(request, date, 'flexibility');
  expect(partial.status).toBe('partial');
  expect(partial.actual.activities[0].details).toMatchObject({ completedHolds: 0, skippedHolds: 1 });
});
