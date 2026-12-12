import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { allBlocks, chooseWorkoutExercise, expectCoreControlVisible, expectNoHorizontalOverflow, freezeClock, monday, openTrainingDay, readBlock, readDay } from '../fixtures/training';

test('Monday Today separates preview from direct start and requires daily flexibility', async ({ page, request }) => {
  await openTrainingDay(page, monday);
  await expect(page.getByLabel('Training focus', { exact: true })).toHaveText('Upper');
  await page.getByLabel('Training focus', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.gstack/qa-reports/screenshots/focused-after-phone-today.png' });
  await expect(page.getByRole('button', { name: 'Start Upper A', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Flexibility', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Start.*warm.?up/i })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  const mondayPlan = allBlocks(await readDay(request, monday));
  expect(mondayPlan.filter(block => block.required).map(block => block.name)).toEqual(['Upper A', 'Handstand', 'Flexibility']);
  expect(mondayPlan.find(block => block.blockKey === 'upper_a')?.prescription.activities).toHaveLength(8);
  for (let day = 7; day <= 13; day++) {
    const flexibility = await readBlock(request, `2026-09-${day.toString().padStart(2, '0')}`, 'flexibility');
    expect(flexibility.required).toBe(true);
    expect(flexibility.prescription.activities[0].durationSeconds).toBe(705);
  }
  const tuesdayCheckins = allBlocks(await readDay(request, '2026-09-08')).flatMap(block => block.prescription.activities).filter(activity => activity.type === 'check_in');
  expect(tuesdayCheckins.map(activity => activity.key)).toEqual(['knee_during', 'knee_evening']);
  const wednesdayCheckin = await readBlock(request, '2026-09-09', 'knee_checkin_from_tuesday');
  expect(wednesdayCheckin.required).toBe(true);
  expect(wednesdayCheckin.prescription.activities.map(activity => activity.key)).toEqual(['knee_next_morning']);

  await page.getByRole('button', { name: 'Preview Upper A', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect((await readBlock(request, monday, 'upper_a')).status).toBe('not_started');
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).click();
  await page.getByRole('button', { name: 'Start Upper A', exact: true }).click();
  await expect(page).toHaveURL(/\/workout\/2026-09-07_upper_a/);
  await expect(page.getByRole('button', { name: 'Done warming up', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readBlock(request, monday, 'upper_a')).status).toBe('in_progress');
});

test('Today continues the active regimen after the nominal program end', async ({ page }) => {
  await openTrainingDay(page, '2026-11-30');

  await expect(page.getByText('Week 13 · Continuing program', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Training focus', { exact: true })).toHaveText('Upper');
  await expect(page.getByRole('button', { name: 'Start Upper A', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Monday, Nov 30 · Upper', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Next week', exact: true })).toBeEnabled();
});

test('desktop navigation stays read-only and has no out-of-scope product surfaces', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await freezeClock(page);
  await page.goto('/');
  for (const destination of ['History', 'Program', 'Review', 'Today']) {
    await page.getByRole('link', { name: destination, exact: true }).click();
    await expectNoHorizontalOverflow(page);
    await expect(page.getByRole('button', { name: /sign in|log in|create account|edit program|build program|AI recommend/i })).toHaveCount(0);
    await expect(page.getByText(/streak|leaderboard|personal record|crush it|optimal load/i)).toHaveCount(0);
    if (destination === 'Program') {
      await expect(page.getByText(/Starting reference:\s+undefined/i)).toHaveCount(0);
      await expect(page.getByText(/Starting reference:\s+Bodyweight/i).first()).toBeVisible();
    }
  }
});

test('workout records band, original units, RIR and explicit rest; finish remains partial', async ({ page, request }) => {
  const date = '2026-09-14';
  await openTrainingDay(page, date);
  await page.getByRole('button', { name: 'Start Upper A', exact: true }).click();
  await page.clock.fastForward(60_000);
  await page.getByRole('button', { name: 'Done warming up', exact: true }).click();
  const highPull = page.getByRole('form', { name: 'Band-assisted high pull set 1', exact: true });
  await highPull.getByLabel('Band name', { exact: true }).fill('thick green band');
  await highPull.getByLabel('Reps', { exact: true }).fill('3');
  await highPull.getByLabel('RIR', { exact: true }).fill('2');
  await highPull.getByRole('button', { name: 'Complete set 1', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rest timer' }).getByText('02:00', { exact: true })).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('complementary', { name: 'Rest timer' }).getByText('01:50', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '+30 sec', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rest timer' }).getByText('02:20', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  await page.getByRole('button', { name: 'End rest without recording', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rest timer' })).toHaveCount(0);
  expect((await readBlock(request, date, 'upper_a')).actual.sets[0].restSeconds).toBeNull();

  await chooseWorkoutExercise(page, 'Bench press');
  const first = page.getByRole('form', { name: 'Bench press set 1', exact: true });
  await first.getByLabel('Load', { exact: true }).fill('');
  await first.getByRole('button', { name: 'Complete set 1', exact: true }).click();
  expect((await readBlock(request, date, 'upper_a')).actual.sets.filter(set => set.exerciseKey === 'bench_press')).toHaveLength(0);
  await first.getByLabel('Load', { exact: true }).fill('140');
  await first.getByRole('group', { name: 'Load unit', exact: true }).getByRole('button', { name: 'lb', exact: true }).click();
  await first.getByLabel('Reps', { exact: true }).fill('6');
  await first.getByLabel('RIR', { exact: true }).fill('1');
  await first.getByRole('button', { name: 'Complete set 1', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rest timer' })).toBeVisible();
  await page.clock.fastForward(30_000);
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  const details = page.getByRole('dialog');
  await details.getByText('Recorded sets and previous training', { exact: true }).click();
  await details.getByRole('button', { name: 'Edit Bench press, set 1' }).click();
  await details.getByLabel('Load', { exact: true }).fill('140.5');
  await details.getByRole('button', { name: 'Save set 1 changes', exact: true }).click();
  await details.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Use for next set', exact: true }).click();
  await page.clock.fastForward(30_000);
  await page.getByRole('button', { name: 'Start next set', exact: true }).click();
  await expect.poll(async () => (await readBlock(request, date, 'upper_a')).actual.sets.find(set => set.exerciseKey === 'bench_press' && set.setNumber === 1)?.restSeconds).toBe(60);

  const second = page.getByRole('form', { name: 'Bench press set 2', exact: true });
  // Applying the correction offer carries the corrected current-session set.
  await expect(second.getByLabel('Load', { exact: true })).toHaveValue('140.5');
  await expect(second.getByLabel('Reps', { exact: true })).toHaveValue('6');
  await expect(second.getByLabel('RIR', { exact: true })).toHaveValue('');
  await second.getByRole('group', { name: 'Load unit', exact: true }).getByRole('button', { name: 'kg', exact: true }).click();
  await second.getByLabel('Load', { exact: true }).fill('60');
  await second.getByLabel('Reps', { exact: true }).fill('5');
  await second.getByLabel('RIR', { exact: true }).fill('2');
  await second.getByRole('button', { name: 'Complete set 2', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rest timer' })).toBeVisible();
  await page.clock.fastForward(90_000);
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  await page.getByRole('button', { name: 'End rest without recording', exact: true }).click();
  const third = page.getByRole('form', { name: 'Bench press set 3', exact: true });
  await third.getByLabel('Reps', { exact: true }).fill('4');
  await third.getByRole('button', { name: 'Complete set 3', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rest timer' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  await page.getByRole('button', { name: 'End rest without recording', exact: true }).click();
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  await page.getByRole('button', { name: 'Review and finish', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(/RIR/i);
  await expect(page.getByRole('button', { name: 'Finish Upper A', exact: true })).toHaveCount(0);
  // Finishing returns this day's Today; Today shows it instead of reading it again.
  const todayReads: string[] = [];
  page.on('request', (sent) => { const url = new URL(sent.url()); if (url.pathname === '/api/today') todayReads.push(url.search); });
  await page.getByRole('button', { name: 'Finish as partial', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  await expect(page.getByRole('button', { name: 'Preview Upper A', exact: true })).toContainText('partial');
  expect(todayReads).toEqual([]);

  const block = await readBlock(request, date, 'upper_a');
  expect(block.status).toBe('partial');
  const bench = block.actual.sets.filter(set => set.exerciseKey === 'bench_press');
  expect(bench.map(set => [set.loadValue, set.loadUnit, set.reps, set.rir])).toEqual([[140.5, 'lb', 6, 1], [60, 'kg', 5, 2], [60, 'kg', 4, null]]);
  expect(bench[1].restSeconds).toBeNull();
  expect(block.actual.sets.find(set => set.exerciseKey === 'band_assisted_high_pull')?.bandLabel).toBe('thick green band');
  expect((await readBlock(request, date, 'flexibility')).status).toBe('not_started');
  await page.goto(`/history/${date}`);
  await expect(page.getByRole('table', { name: 'Bench press actual sets', exact: true })).toContainText('140.5 lb');
  await expect(page.getByRole('table', { name: 'Bench press actual sets', exact: true })).toContainText('60 kg');
  await page.getByRole('link', { name: 'Review', exact: true }).click();
  await page.getByLabel('From', { exact: true }).fill('2026-09-13');
  await page.getByLabel('To', { exact: true }).fill('2026-09-19');
  await page.getByRole('button', { name: 'View period', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Bench press actual sets', exact: true })).toContainText('140.5 lb');
  await expect(page.getByText(/restSeconds|loadValue|bandLabel/)).toHaveCount(0);
  await expect(page.getByText(/Rest not recorded/).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export week JSON', exact: true }).click();
  const download = await downloadReady;
  expect(await download.failure()).toBeNull();
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported.range).toEqual({ from: '2026-09-13', to: '2026-09-19' });
  expect(exported).not.toHaveProperty('recommendations');
  await expect(page.getByText(/recommendation|recommended load|progressive overload/i)).toHaveCount(0);
  const exportedUpper = exported.sessions.find((day: { date: string }) => day.date === date).blocks.find((entry: { blockKey: string }) => entry.blockKey === 'upper_a');
  expect(exportedUpper.actual.sets).toEqual(block.actual.sets);
  await page.getByRole('link', { name: 'History', exact: true }).click();
  await expect(page.getByRole('link', { name: /Monday, Sep 14/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Saturday, Sep 19|Friday, Sep 18/ })).toHaveCount(0);
});

test('unilateral work records one load and distinct left and right reps', async ({ page, request }) => {
  const date = '2026-09-13';
  await openTrainingDay(page, date);
  await page.getByRole('button', { name: 'Start Lower A', exact: true }).click();
  await chooseWorkoutExercise(page, 'Supported single-leg RDL');
  const row = page.getByRole('form', { name: 'Supported single-leg RDL set 1', exact: true });
  await page.getByRole('button', { name: 'Workout details', exact: true }).click();
  await page.getByRole('dialog').getByRole('combobox', { name: 'Load mode', exact: true }).selectOption('external_weight');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await row.getByLabel('Load', { exact: true }).fill('40');
  await row.getByRole('group', { name: 'Load unit', exact: true }).getByRole('button', { name: 'lb', exact: true }).click();
  await row.getByLabel('Left reps', { exact: true }).fill('8');
  await row.getByLabel('Right reps', { exact: true }).fill('7');
  await row.getByLabel('RIR', { exact: true }).fill('2');
  await expectCoreControlVisible(row.getByRole('button', { name: 'Complete set 1', exact: true }));
  await expectCoreControlVisible(row.getByRole('button', { name: 'Increase Left reps', exact: true }));
  await expectCoreControlVisible(row.getByRole('button', { name: 'Increase Right reps', exact: true }));
  await page.screenshot({ path: '.gstack/qa-reports/screenshots/focused-after-phone-unilateral.png' });
  await row.getByRole('button', { name: 'Complete set 1', exact: true }).click();
  await expect.poll(async () => (await readBlock(request, date, 'lower_a')).actual.sets.length).toBe(1);
  expect((await readBlock(request, date, 'lower_a')).actual.sets[0]).toMatchObject({ loadValue: 40, loadUnit: 'lb', leftReps: 8, rightReps: 7, rir: 2 });
  await expectNoHorizontalOverflow(page);
});

test('Friday sport replacement preserves the run and persists to history and report', async ({ page, request }) => {
  const date = '2026-09-11';
  await openTrainingDay(page, date);
  await expect(page.getByLabel('Training focus', { exact: true })).toContainText(/run/i);
  await page.getByRole('button', { name: 'Start Easy run', exact: true }).click();
  await page.getByRole('button', { name: 'Replace with sport', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Replace run with sport' });
  await dialog.getByLabel('Sport', { exact: true }).fill('padel');
  await dialog.getByLabel('Actual duration (minutes)', { exact: true }).fill('75');
  await dialog.getByLabel('Note (optional)', { exact: true }).fill('Played doubles; conversational effort.');
  await dialog.getByRole('button', { name: 'Record sport replacement', exact: true }).click();
  await expect(page).toHaveURL(`/?date=${date}`);
  await expect(page.getByText(/Replaced by padel/)).toBeVisible();
  await page.reload();
  const recorded = await readBlock(request, date, 'easy_run');
  expect(recorded.status).toBe('replaced');
  expect(recorded.replacement).toMatchObject({ activityType: 'padel', durationSeconds: 4500 });
  expect(recorded.prescription.activities[0]).toMatchObject({ type: 'run', durationSeconds: { min: 2100, max: 2700 } });
  await page.goto(`/history/${date}`);
  await expect(page.getByText(/padel/i).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const report = await request.get('/api/reports/weekly?from=2026-09-06&to=2026-09-12');
  expect(report.ok()).toBeTruthy();
  const evidence = await report.json();
  expect(evidence).not.toHaveProperty('recommendations');
  expect(evidence.sessions.find((day: { date: string }) => day.date === date).blocks.find((block: { blockKey: string }) => block.blockKey === 'easy_run')).toMatchObject({ status: 'replaced', replacement: { activityType: 'padel', durationSeconds: 4500 } });
});
