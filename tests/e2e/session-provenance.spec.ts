import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

import type { HistoryResponse, PrescriptionActivity, TrainingBlock, WeeklyReportResponse } from "../../src/lib/contracts";

const original: PrescriptionActivity = { key: "chest_supported_row", name: "Chest-supported row", type: "exercise", optional: false, sets: { min: 3, max: 3 }, reps: { min: 8, max: 10 }, rir: { min: 1, max: 2 }, restSeconds: 120 };
const replacement: PrescriptionActivity = { key: "cable_row", name: "Cable row", type: "exercise", optional: false, sets: { min: 2, max: 2 }, reps: { min: 8, max: 10 }, rir: { min: 1, max: 2 }, restSeconds: 120 };
const laterReplacement: PrescriptionActivity = { key: "back_squat", name: "Back squat", type: "exercise", optional: false, sets: { min: 2, max: 2 }, reps: { min: 5, max: 6 }, rir: { min: 1, max: 2 }, restSeconds: 180 };
const added: PrescriptionActivity = { key: "lateral_raise", name: "Lateral raise", type: "exercise", optional: true, sets: { min: 2, max: 2 }, reps: { min: 10, max: 12 } };
const addedReplacement: PrescriptionActivity = { key: "lat_pulldown", name: "Lat pulldown", type: "exercise", optional: true, sets: { min: 2, max: 2 }, reps: { min: 8, max: 10 } };
const skipped: PrescriptionActivity = { key: "leg_curl", name: "Leg curl", type: "exercise", optional: false, sets: { min: 3, max: 3 }, reps: { min: 8, max: 10 } };

const block: TrainingBlock = {
  id: "2026-09-07_upper_a",
  dayId: "2026-09-07",
  blockKey: "upper_a",
  name: "Upper A",
  kind: "strength",
  status: "partial",
  category: "main",
  required: true,
  estimatedMinutes: 60,
  summary: "Upper-body strength",
  startedAt: "2026-09-07T15:00:00.000Z",
  completedAt: "2026-09-07T16:00:00.000Z",
  note: null,
  replacement: null,
  prescription: { activities: [replacement, added] },
  actual: {
    sets: [
      { id: 1, blockId: "2026-09-07_upper_a", exerciseKey: original.key, setNumber: 1, loadMode: "external_weight", loadValue: 80, loadUnit: "lb", bandLabel: null, reps: 10, leftReps: null, rightReps: null, rir: 2, restSeconds: 120, details: {}, completedAt: "2026-09-07T15:15:00.000Z" },
      { id: 2, blockId: "2026-09-07_upper_a", exerciseKey: replacement.key, setNumber: 2, loadMode: "external_weight", loadValue: 90, loadUnit: "lb", bandLabel: null, reps: 9, leftReps: null, rightReps: null, rir: 1, restSeconds: 120, details: {}, completedAt: "2026-09-07T15:20:00.000Z" },
      { id: 3, blockId: "2026-09-07_upper_a", exerciseKey: added.key, setNumber: 1, loadMode: "external_weight", loadValue: 15, loadUnit: "lb", bandLabel: null, reps: 12, leftReps: null, rightReps: null, rir: 2, restSeconds: null, details: {}, completedAt: "2026-09-07T15:30:00.000Z" },
    ],
    activities: [],
  },
  previousPerformance: null,
  sessionPrescription: {
    schemaVersion: 1,
    sourceProgram: { id: "block-1-v2", version: "2.0.0" },
    block: { key: "upper_a", name: "Upper A", kind: "strength", category: "main", required: true, estimatedMinutes: 60, summary: "Upper-body strength" },
    slots: [
      { slotId: original.key, original, effective: replacement, disposition: "active", countsTowardCompletion: true, provenance: { kind: "replacement", replacedActivityKey: original.key, replacedActivityName: original.name, replacedAfterCompletedSets: 1, reason: "machine unavailable", changedAt: "2026-09-07T15:16:00.000Z" } },
      { slotId: "added:lateral", original: null, effective: added, disposition: "active", countsTowardCompletion: false, provenance: { kind: "added", addedAt: "2026-09-07T15:25:00.000Z" } },
      { slotId: skipped.key, original: skipped, effective: skipped, disposition: "skipped", countsTowardCompletion: true, provenance: { kind: "prescribed" } },
    ],
    changes: [],
  },
  prescriptionRevision: 3,
  daySlotId: "upper_a",
  dayProvenance: { kind: "prescribed" },
  schedule: { role: "movable_bundle", plannedDate: "2026-09-07", scheduledDate: "2026-09-07", adjusted: false },
};

const history: HistoryResponse = { days: [{ date: "2026-09-07", dayName: "Monday", programWeek: 1, blocks: [block] }], nextOffset: null };
const report: WeeklyReportResponse = {
  range: { from: "2026-09-06", to: "2026-09-12" },
  program: { id: "block-1-v2", name: "Block 1", version: "2.0.0", startsOn: "2026-09-06", weekNumber: 1, totalWeeks: 4, isCalibration: false },
  requiredSummary: { not_started: 0, in_progress: 0, complete: 0, partial: 1, skipped: 0, replaced: 0, total: 1 },
  sessions: history.days,
  missingCalibrationFields: [{ date: "2026-09-07", blockId: block.id, exerciseKey: original.key, setNumber: 1, fields: ["rir"] }],
  symptomNotes: [],
};

test("History labels workouts from before the current program without negative week numbers", async ({ page }) => {
  const earlierHistory: HistoryResponse = {
    days: [{ date: "2026-08-24", dayName: "Monday", programWeek: -1, blocks: [block] }],
    nextOffset: null,
  };
  await page.route("**/api/history*", (route) => route.fulfill({ json: earlierHistory }));

  await page.goto("/history");
  await expect(page.getByText("Before current program", { exact: true })).toBeVisible();
  await expect(page.getByText("Program week -1", { exact: true })).toHaveCount(0);
});

test("History and Review render frozen prescription provenance without folding additions into adherence", async ({ page }) => {
  await page.route("**/api/history*", (route) => route.fulfill({ json: history }));
  await page.route("**/api/reports/weekly*", (route) => route.fulfill({ json: report }));

  await page.goto("/history/2026-09-07");
  await expect(page.getByLabel("Session changes")).toContainText("Cable row replaced Chest-supported row · machine unavailable");
  await expect(page.getByLabel("Session changes")).toContainText("1 Chest-supported row set recorded before replacement");
  await expect(page.getByLabel("Session changes")).toContainText("Lateral raise · added today");
  await expect(page.getByLabel("Session changes")).toContainText("Leg curl · skipped");
  await expect(page.getByText("Originally prescribed · replaced during this session", { exact: true })).toBeVisible();
  await expect(page.getByText("Effective replacement · counts toward prescribed-work completion", { exact: true })).toBeVisible();
  await expect(page.getByText("Added today · does not count toward prescribed-work completion", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Chest-supported row actual sets" })).toContainText("80 lb");
  await expect(page.getByRole("table", { name: "Cable row actual sets" })).toContainText("90 lb");
  await expect(page.getByText("No actuals recorded before skip.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.goto("/review");
  await expect(page.getByText("Added exercises are shown in session evidence but do not increase prescribed-work totals.", { exact: true })).toBeVisible();
  await expect(page.getByText("Exports preserve the frozen prescription, replacements, additions, skips, and recorded actuals.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Required block results")).toContainText("1Partial");
  await expect(page.getByLabel("Session changes")).toContainText("Cable row replaced Chest-supported row");
  await expect(page.getByText("Chest-supported row, set 1", { exact: true })).toBeVisible();

  const downloadReady = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export week JSON", exact: true }).click();
  const download = await downloadReady;
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(exported.sessions[0].blocks[0].sessionPrescription.slots).toEqual(block.sessionPrescription?.slots);
  expect(exported.requiredSummary.total).toBe(1);
});

test("exercise-filter History finds both original and replacement keys from the frozen slot", async ({ page }) => {
  await page.route("**/api/history*", (route) => route.fulfill({ json: history }));

  await page.goto(`/history?exercise=${original.key}`);
  await expect(page.getByRole("heading", { name: original.name, exact: true }).first()).toBeVisible();
  await expect(page.getByRole("table", { name: `${original.name} actual sets` })).toContainText("80 lb");
  await expect(page.getByRole("table", { name: `${replacement.name} actual sets` })).toHaveCount(0);
  await expect(page.getByLabel("Session changes")).toContainText(`Cable row replaced ${original.name}`);

  await page.goto(`/history?exercise=${replacement.key}`);
  await expect(page.getByRole("heading", { name: replacement.name, exact: true }).first()).toBeVisible();
  await expect(page.getByRole("table", { name: `${replacement.name} actual sets` })).toContainText("90 lb");
  await expect(page.getByRole("table", { name: `${original.name} actual sets` })).toHaveCount(0);
});

test("History retains addition and replacement provenance when those effective activities are later skipped", async ({ page }) => {
  const skippedAfterChanges: HistoryResponse = structuredClone(history);
  const slots = skippedAfterChanges.days[0]!.blocks[0]!.sessionPrescription!.slots;
  slots[0]!.disposition = "skipped";
  slots[1]!.disposition = "skipped";
  await page.route("**/api/history*", (route) => route.fulfill({ json: skippedAfterChanges }));

  await page.goto("/history/2026-09-07");
  const changes = page.getByLabel("Session changes");
  await expect(changes).toContainText("Cable row replaced Chest-supported row · machine unavailable");
  await expect(changes).toContainText("Cable row · replacement skipped");
  await expect(changes).toContainText("Lateral raise · added today");
  await expect(changes).toContainText("Lateral raise · added exercise skipped");
  await expect(page.getByText("Effective replacement · skipped", { exact: true })).toBeVisible();
  await expect(page.getByText("Added today · skipped · does not count toward prescribed-work completion", { exact: true })).toBeVisible();
});

test("History preserves every performed identity across multi-hop and added-exercise replacements", async ({ page }) => {
  const chained: HistoryResponse = structuredClone(history);
  const chainedBlock = chained.days[0]!.blocks[0]!;
  const snapshot = chainedBlock.sessionPrescription!;
  snapshot.slots[0]!.effective = laterReplacement;
  snapshot.slots[0]!.provenance = { kind: "replacement", replacedActivityKey: replacement.key, replacedActivityName: replacement.name, replacedAfterCompletedSets: 1, reason: "second machine unavailable", changedAt: "2026-09-07T15:22:00.000Z" };
  snapshot.slots[1]!.effective = addedReplacement;
  snapshot.slots[1]!.provenance = { kind: "replacement", replacedActivityKey: added.key, replacedActivityName: added.name, replacedAfterCompletedSets: 1, reason: null, changedAt: "2026-09-07T15:32:00.000Z" };
  snapshot.changes = [
    { type: "replace", slotId: original.key, changedAt: "2026-09-07T15:16:00.000Z", reason: "machine unavailable", previousActivity: original },
    { type: "replace", slotId: original.key, changedAt: "2026-09-07T15:22:00.000Z", reason: "second machine unavailable", previousActivity: replacement },
    { type: "add", slotId: "added:lateral", changedAt: "2026-09-07T15:25:00.000Z", reason: null },
    { type: "replace", slotId: "added:lateral", changedAt: "2026-09-07T15:32:00.000Z", reason: null, previousActivity: added },
  ];
  chainedBlock.prescription.activities = [laterReplacement, addedReplacement];
  await page.route("**/api/history*", (route) => route.fulfill({ json: chained }));

  await page.goto("/history/2026-09-07");
  await expect(page.getByLabel("Session changes")).toContainText("Cable row replaced Chest-supported row · machine unavailable");
  await expect(page.getByLabel("Session changes")).toContainText("Back squat replaced Cable row · second machine unavailable");
  await expect(page.getByLabel("Session changes")).toContainText("Lateral raise · added today");
  await expect(page.getByLabel("Session changes")).toContainText("Lat pulldown replaced Lateral raise");
  await expect(page.getByRole("table", { name: "Chest-supported row actual sets" })).toContainText("80 lb");
  await expect(page.getByRole("table", { name: "Cable row actual sets" })).toContainText("90 lb");
  await expect(page.getByRole("table", { name: "Lateral raise actual sets" })).toContainText("15 lb");
  await expect(page.getByText("Performed before a later replacement", { exact: true })).toBeVisible();
  await expect(page.getByText("Added today · performed before a later replacement", { exact: true })).toBeVisible();

  await page.goto(`/history?exercise=${replacement.key}`);
  await expect(page.getByRole("table", { name: "Cable row actual sets" })).toContainText("90 lb");
});

test("older History without a snapshot keeps the day-bound prescription presentation", async ({ page }) => {
  const legacy: HistoryResponse = structuredClone(history);
  const legacyBlock = legacy.days[0]!.blocks[0]!;
  legacyBlock.sessionPrescription = null;
  legacyBlock.prescription.activities = [original];
  legacyBlock.actual.sets = legacyBlock.actual.sets.filter((set) => set.exerciseKey === original.key);
  await page.route("**/api/history*", (route) => route.fulfill({ json: legacy }));

  await page.goto("/history/2026-09-07");
  await expect(page.getByRole("table", { name: `${original.name} actual sets` })).toContainText("80 lb");
  await expect(page.getByLabel("Session changes")).toHaveCount(0);
  await expect(page.getByText(/added today|effective replacement|originally prescribed/i)).toHaveCount(0);
});
