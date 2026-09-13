import type { APIRequestContext, Locator, Page } from '@playwright/test';
import type { WeekScheduleResponse } from '../../src/lib/contracts';
import { test, expect, allBlocks, expectCoreControlVisible, expectNoHorizontalOverflow, readBlock, readDay } from '../fixtures/week-adjustment';

const endpoint = '/api/week-adjustments';
const weekStart = '2026-09-06';
const wed = '2026-09-09';
const thu = '2026-09-10';
const row = (dialog: Locator, name: string) => dialog.getByRole('button', { name: new RegExp(`^${name} ·`) });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Adjust week', exact: true });
async function schedule(request: APIRequestContext): Promise<WeekScheduleResponse> {
  const response = await request.get(`${endpoint}?weekStart=${weekStart}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
async function swap(request: APIRequestContext, fromDate = wed, toDate = thu, expectedRevision = 0) {
  return request.post(endpoint, { data: { action: 'swap', weekStart, fromDate, toDate, expectedRevision } });
}
async function openReview(page: Page) {
  await page.getByRole('button', { name: 'Adjust week', exact: true }).click();
  await row(sheet(page), 'Wednesday, Sep 9').click();
  await expect(sheet(page).getByRole('heading', { name: 'Swap with which day?', exact: true })).toBeFocused();
  await row(sheet(page), 'Thursday, Sep 10').click();
  await expect(sheet(page).getByRole('heading', { name: 'Review swap', exact: true })).toBeFocused();
}
async function confirm(page: Page) {
  await sheet(page).getByRole('button', { name: 'Confirm swap', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
}

test('source → target → review is reversible, anchored reasons stay visible, and closing never writes', async ({ page, request }) => {
  await page.goto('/?date=2026-09-07');
  const startUpperA = page.getByRole('button', { name: 'Start Upper A', exact: true });
  await startUpperA.scrollIntoViewIfNeeded();
  await expectCoreControlVisible(startUpperA);
  await page.getByRole('button', { name: 'Adjust week', exact: true }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Choose a day to move', exact: true })).toBeFocused();
  await expect(sheet(page).getByRole('button', { name: /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),/ })).toHaveCount(7);
  await expect(sheet(page).getByRole('button', { name: /Sunday, Sep 6/ })).toBeDisabled();
  await expect(sheet(page).getByRole('button', { name: /Monday, Sep 7/ })).toBeDisabled();
  await expect(sheet(page).getByText('Today or earlier', { exact: true }).first()).toBeVisible();
  await expect(row(sheet(page), 'Tuesday, Sep 8')).toBeDisabled();
  await expect(sheet(page).getByText('Fixed: linked next-morning knee check', { exact: true })).toBeVisible();
  await expect(row(sheet(page), 'Saturday, Sep 12')).toBeDisabled();
  await expect(sheet(page).getByText('Fixed class day', { exact: true })).toBeVisible();
  await row(sheet(page), 'Wednesday, Sep 9').click();
  await expect(row(sheet(page), 'Wednesday, Sep 9')).toBeDisabled();
  await expect(sheet(page).getByText('Selected day', { exact: true })).toBeVisible();
  await row(sheet(page), 'Thursday, Sep 10').click();
  for (const [date, before, after] of [['Wednesday, Sep 9', /Recovery/, /Upper B/], ['Thursday, Sep 10', /Upper B/, /Recovery/]] as const) {
    const preview = sheet(page).getByRole('group', { name: date, exact: true });
    await expect(preview).toContainText('Before');
    await expect(preview).toContainText('After');
    await expect(preview).toContainText(before);
    await expect(preview).toContainText(after);
    await expect(preview).toContainText(new RegExp(`Before[\\s\\S]*${before.source}[\\s\\S]*After[\\s\\S]*${after.source}`));
  }
  await expect(sheet(page)).toContainText(/walk/i);
  await expect(sheet(page)).toContainText(/Handstand/);
  await expect(sheet(page).getByText('Flexibility stays on both days.', { exact: true })).toBeVisible();
  await expect(sheet(page).getByText('Your knee check-in from Tuesday stays Wednesday.', { exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Swap with which day?', exact: true })).toBeFocused();
  await sheet(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Choose a day to move', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Adjust week', exact: true })).toBeFocused();
  expect((await schedule(request)).revision).toBe(0);
});

test('Wed/Thu swap preserves anchors and selected date, moves exactly the bundle, and supports one-level Undo', async ({ page, request }, testInfo) => {
  const beforeWed = allBlocks(await readDay(request, wed));
  const beforeThu = allBlocks(await readDay(request, thu));
  await page.goto(`/?date=${wed}`);
  await page.screenshot({ path: testInfo.outputPath('week-before-mobile.png') });
  await openReview(page);
  await page.screenshot({ path: testInfo.outputPath('week-review-mobile.png') });
  await confirm(page);
  await expect(page).toHaveURL(`/?date=${wed}`);
  await expect(page.getByRole('button', { name: 'Adjust week', exact: true })).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Training week' }).getByRole('button', { name: 'Wednesday, Sep 9 · Upper', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: 'Training week' }).getByRole('button', { name: 'Monday, Sep 7 · Upper', exact: true })).toHaveAttribute('aria-current', 'date');
  await expect(page.getByText('Moved from Thu, Sep 10', { exact: true }).first()).toBeVisible();
  const startUpperB = page.getByRole('button', { name: 'Start Upper B', exact: true });
  await startUpperB.scrollIntoViewIfNeeded();
  await expectCoreControlVisible(startUpperB);
  const afterWed = allBlocks(await readDay(request, wed));
  const afterThu = allBlocks(await readDay(request, thu));
  const keys = (blocks: typeof afterWed) => blocks.map(block => block.blockKey).sort();
  expect(keys(afterWed)).toEqual(['flexibility', 'handstand_five', 'knee_checkin_from_tuesday', 'upper_b']);
  expect(keys(afterThu)).toEqual(['flexibility', 'recovery', 'walk']);
  for (const [before, after, key] of [[beforeWed, afterWed, 'flexibility'], [beforeWed, afterWed, 'knee_checkin_from_tuesday'], [beforeThu, afterThu, 'flexibility']] as const) {
    expect(after.find(block => block.blockKey === key)).toEqual(before.find(block => block.blockKey === key));
  }
  const moved = afterWed.find(block => block.blockKey === 'upper_b')!;
  expect(moved.schedule).toEqual({ role: 'movable_bundle', plannedDate: thu, scheduledDate: wed, adjusted: true });
  expect(moved.actual).toEqual({ sets: [], activities: [] });
  expect(moved.status).toBe('not_started');
  expect(moved.prescription).toEqual(beforeThu.find(block => block.blockKey === 'upper_b')!.prescription);
  await page.getByRole('button', { name: 'Preview Upper B', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Upper B');
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).click();
  expect((await readBlock(request, wed, 'upper_b')).status).toBe('not_started');
  await page.screenshot({ path: testInfo.outputPath('week-after-mobile.png') });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await schedule(request)).revision).toBe(2);
  expect((await schedule(request)).undo).toBeNull();
  expect(keys(allBlocks(await readDay(request, wed)))).toEqual(keys(beforeWed));
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});

test('date-bound evidence remains unchanged and does not lock the movable bundle', async ({ page, request }) => {
  const flex = await readBlock(request, wed, 'flexibility');
  const knee = await readBlock(request, wed, 'knee_checkin_from_tuesday');
  expect((await request.post(`/api/blocks/${flex.id}`, { data: { action: 'start' } })).ok()).toBeTruthy();
  expect((await request.post('/api/activities', { data: { blockId: knee.id, activityKey: 'knee_next_morning', status: 'complete', details: { note: 'Anchor evidence', severity: 2 } } })).ok()).toBeTruthy();
  const savedFlex = await readBlock(request, wed, 'flexibility');
  const savedKnee = await readBlock(request, wed, 'knee_checkin_from_tuesday');
  await page.goto(`/?date=${wed}`);
  await openReview(page);
  await confirm(page);
  expect(await readBlock(request, wed, 'flexibility')).toEqual(savedFlex);
  expect(await readBlock(request, wed, 'knee_checkin_from_tuesday')).toEqual(savedKnee);
});

test('optional-member evidence locks the whole bundle and starting moved work disables Undo', async ({ page, request }) => {
  const optional = await readBlock(request, wed, 'walk');
  expect((await request.post(`/api/blocks/${optional.id}`, { data: { action: 'start' } })).ok()).toBeTruthy();
  await page.goto(`/?date=${wed}`);
  await page.getByRole('button', { name: 'Adjust week', exact: true }).click();
  await expect(row(sheet(page), 'Wednesday, Sep 9')).toBeDisabled();
  await expect(sheet(page).getByText('Training already started or recorded', { exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).click();
  expect((await swap(request)).status()).toBe(400);
  expect((await swap(request, thu, '2026-09-11')).ok()).toBeTruthy();
  await page.goto('/?date=2026-09-11');
  await page.getByRole('button', { name: 'Start Upper B', exact: true }).click();
  await expect(page).toHaveURL(/\/workout\//);
  await page.goto('/?date=2026-09-11');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await expect(page.getByText('Undo unavailable: training started or a date has passed.', { exact: true })).toBeVisible();
  expect((await schedule(request)).undo?.canUndo).toBe(false);
});

test('a stale review cannot overwrite a second-tab swap and duplicate revisions never swap back', async ({ page, request }) => {
  await page.goto(`/?date=${wed}`);
  await openReview(page);
  expect((await swap(request)).ok()).toBeTruthy();
  await sheet(page).getByRole('button', { name: 'Confirm swap', exact: true }).click();
  await expect(page.getByText('This week changed. Review it again before swapping.', { exact: true })).toBeVisible();
  const duplicate = await swap(request);
  expect(duplicate.status()).toBe(409);
  expect((await duplicate.json()).error.code).toBe('STALE_WEEK');
  expect((await schedule(request)).revision).toBe(1);
  await page.getByRole('button', { name: 'Reload week', exact: true }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Choose a day to move', exact: true })).toBeVisible();
});

test('rapid confirmation has one mutation and uncertain response requires reload, not retry', async ({ page, request }) => {
  await page.goto(`/?date=${wed}`);
  await openReview(page);
  let mutations = 0;
  await page.route('**/api/week-adjustments', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    mutations++;
    await route.fetch(); // Commit successfully, then lose the response.
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Response unavailable' } }) });
  });
  // Two activation events in one task exercise the synchronous submit latch.
  await sheet(page).getByRole('button', { name: 'Confirm swap', exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(page.getByText('Could not confirm the change. Reload this week before trying again.', { exact: true })).toBeVisible();
  expect(mutations).toBe(1);
  expect((await schedule(request)).revision).toBe(1);
  await page.getByRole('button', { name: 'Reload week', exact: true }).click();
  expect(mutations).toBe(1);
  expect((await schedule(request)).days.find(day => day.date === wed)?.movableBundle?.mainBlockKey).toBe('upper_b');
});

test('moved stale route cannot start, swap/review do not pollute History, and actuals retain provenance', async ({ page, request }) => {
  const old = await readBlock(request, thu, 'upper_b');
  expect((await swap(request)).ok()).toBeTruthy();
  await page.goto(`/workout/${old.id}`);
  await expect(page.getByText('This workout moved or is no longer available. Return to Today to open its current schedule.', { exact: true })).toBeVisible();
  expect((await request.post(`/api/blocks/${old.id}`, { data: { action: 'start' } })).status()).toBe(404);
  await page.goto('/review?from=2026-09-06&to=2026-09-12');
  await expect(page.getByText('Moved from Thu, Sep 10', { exact: true }).first()).toBeVisible();
  expect((await (await request.get('/api/history')).json()).days).toEqual([]);
  await page.goto(`/?date=${wed}`);
  await page.getByRole('button', { name: 'Start Upper B', exact: true }).click();
  const current = await readBlock(request, wed, 'upper_b');
  expect(current.id).not.toBe(old.id);
  expect(current.status).toBe('in_progress');
  await page.goto(`/history/${wed}`);
  await expect(page.getByText('Moved from Thu, Sep 10', { exact: true }).first()).toBeVisible();
  const history = (await (await request.get('/api/history')).json()).days;
  expect(history.map((day: { date: string }) => day.date)).toEqual([wed]);
  const reportResponse = await request.get('/api/reports/weekly?from=2026-09-06&to=2026-09-12');
  expect(reportResponse.ok()).toBeTruthy();
  const report = await reportResponse.json();
  expect(report).not.toHaveProperty('recommendations');
  const reported = report.sessions.find((day: { date: string }) => day.date === wed).blocks.find((block: { blockKey: string }) => block.blockKey === 'upper_b');
  expect(reported.schedule).toEqual(current.schedule);
  expect(reported.actual).toEqual(current.actual);
  const exportResponse = await request.get('/api/export');
  expect(exportResponse.ok()).toBeTruthy();
  const exported = await exportResponse.json();
  expect(exported.weekAdjustments).toEqual(expect.arrayContaining([expect.objectContaining({ weekStart, revision: 1 })]));
});

test('second swap follows current bundle origins and Undo reverses only that latest swap', async ({ request }) => {
  expect((await swap(request)).ok()).toBeTruthy();
  expect((await swap(request, wed, '2026-09-11', 1)).ok()).toBeTruthy();
  expect((await schedule(request)).days.find(day => day.date === '2026-09-11')?.movableBundle?.originDate).toBe(thu);
  const undo = await request.post(endpoint, { data: { action: 'undo', weekStart, expectedRevision: 2 } });
  expect(undo.ok()).toBeTruthy();
  const restored = await schedule(request);
  expect(restored.revision).toBe(3);
  expect(restored.undo).toBeNull();
  expect(restored.days.find(day => day.date === wed)?.movableBundle?.originDate).toBe(thu);
  expect(restored.days.find(day => day.date === thu)?.movableBundle?.originDate).toBe(wed);
  expect((await swap(request, wed, '2026-09-16', 3)).status()).toBe(400);
});

test('native modal keyboard behavior, desktop and 200% effective zoom keep review actions reachable', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/?date=${wed}`);
  await page.getByRole('button', { name: 'Adjust week', exact: true }).focus();
  await page.keyboard.press('Enter');
  for (let index = 0; index < 14; index++) {
    await page.keyboard.press('Tab');
    // Native modality makes the background inert. Chrome may focus its own
    // browser controls during Tab traversal; that is not background-page focus.
    expect(await sheet(page).evaluate(dialog => dialog instanceof HTMLDialogElement && dialog.open && dialog.matches(':modal'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Adjust week', exact: true })).toBeFocused();
  await openReview(page);
  await page.screenshot({ path: testInfo.outputPath('week-review-desktop.png') });
  // Half-size CSS viewport is the reflow equivalent of 200% browser zoom on
  // 1440×1000. Real browser chrome zoom remains a manual final QA check.
  await page.setViewportSize({ width: 720, height: 500 });
  await expectNoHorizontalOverflow(page);
  await expectCoreControlVisible(sheet(page).getByRole('button', { name: 'Confirm swap', exact: true }));
  await page.screenshot({ path: testInfo.outputPath('week-review-200-percent-reflow.png') });
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await openReview(page);
  await expectNoHorizontalOverflow(page);
  await expectCoreControlVisible(sheet(page).getByRole('button', { name: 'Confirm swap', exact: true }));
});
