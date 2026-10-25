import { expect, test, type Page } from '@playwright/test';
import { expectCoreControlVisible, expectNoHorizontalOverflow, openTrainingDay, readDay } from '../fixtures/training';

const workoutRow = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${name}`) });

test('a recovery day can add and remove an untouched workout from the program library', async ({ page, request }) => {
  const date = '2026-09-09';
  await openTrainingDay(page, date);
  const requiredBefore = (await readDay(request, date)).progress.requiredTotal;
  await expect(page.getByRole('button', { name: 'Change workout', exact: true })).toHaveCount(0);
  const add = page.getByRole('button', { name: 'Add workout', exact: true });
  await add.scrollIntoViewIfNeeded();
  await expectCoreControlVisible(add);
  await add.click();

  const picker = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await expect(picker.getByText('Choose from workouts in this program.', { exact: true })).toBeVisible();
  await expect(picker.getByText('This date only. Your program will not change.', { exact: true })).toBeVisible();
  await workoutRow(page, 'Upper A').click();
  await picker.getByRole('button', { name: 'Add workout', exact: true }).click();

  await expect(picker).toHaveCount(0);
  await expect(page.getByText('Added for this date.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Upper A', exact: true })).toBeVisible();
  expect((await readDay(request, date)).progress.requiredTotal).toBe(requiredBefore);

  await page.getByRole('button', { name: 'Remove added workout', exact: true }).click();
  const remove = page.getByRole('dialog', { name: 'Remove added workout', exact: true });
  await expect(remove).toContainText('Remove Upper A');
  await remove.getByRole('button', { name: 'Remove added workout', exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start Upper A', exact: true })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('an untouched main workout uses explicit review and can restore the planned identity', async ({ page, request }) => {
  const date = '2026-09-13';
  await openTrainingDay(page, date);
  const before = await readDay(request, date);
  const planned = before.mainBlock!;
  await page.getByRole('button', { name: 'Change workout', exact: true }).click();

  const picker = page.getByRole('dialog', { name: 'Change workout', exact: true });
  await workoutRow(page, 'Upper B').click();
  await picker.getByRole('button', { name: 'Review change', exact: true }).click();
  await expect(picker.getByRole('heading', { name: 'Review change', exact: true })).toBeFocused();
  await expect(picker).toContainText(`Replace ${planned.name} with Upper B for Sun, Sep 13?`);
  await picker.getByRole('button', { name: 'Change workout', exact: true }).click();

  await expect(picker).toHaveCount(0);
  await expect(page.getByText(`Planned ${planned.name} · changed to Upper B for this date.`, { exact: true })).toBeVisible();
  const changed = await readDay(request, date);
  expect(changed.progress.requiredTotal).toBe(before.progress.requiredTotal);
  expect(changed.mainBlock?.blockKey).toBe('upper_b');

  await page.getByRole('button', { name: 'Restore planned workout', exact: true }).click();
  const restore = page.getByRole('dialog', { name: 'Restore planned workout', exact: true });
  await expectCoreControlVisible(restore.getByRole('button', { name: 'Restore planned workout', exact: true }));
  await restore.getByRole('button', { name: 'Restore planned workout', exact: true }).click();
  await expect(restore).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Start ${planned.name}`, exact: true })).toBeVisible();
  expect((await readDay(request, date)).mainBlock?.blockKey).toBe(planned.blockKey);

  await page.setViewportSize({ width: 720, height: 500 });
  await page.getByRole('button', { name: 'Change workout', exact: true }).click();
  await workoutRow(page, 'Upper B').click();
  await picker.getByRole('button', { name: 'Review change', exact: true }).click();
  await expectNoHorizontalOverflow(page);
  await expectCoreControlVisible(picker.getByRole('button', { name: 'Change workout', exact: true }));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Change workout', exact: true })).toBeFocused();
});

test('starting an added workout fixes its identity and removes destructive day actions', async ({ page }) => {
  const date = '2026-10-14';
  await openTrainingDay(page, date);
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  await workoutRow(page, 'Upper A').click();
  await page.getByRole('dialog', { name: 'Add workout', exact: true }).getByRole('button', { name: 'Add workout', exact: true }).click();
  await page.getByRole('button', { name: 'Start Upper A', exact: true }).click();
  await expect(page).toHaveURL(/\/workout\/2026-10-14_upper_a/);
  await page.goto(`/?date=${date}`);
  await expect(page.getByRole('button', { name: 'Continue Upper A', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove added workout', exact: true })).toHaveCount(0);
  await expect(page.getByText('Added for this date.', { exact: true })).toBeVisible();
});
