import { expect, test } from "@playwright/test";
import type { ExerciseMemory, PrescriptionActivity, SetEntry, TrainingBlock } from "../../src/lib/contracts";

const screenshotRoot = ".gstack/qa-reports/screenshots";
const bench: PrescriptionActivity = { key: "bench", name: "Bench press", type: "exercise", optional: false, sets: { min: 3, max: 3 }, reps: { min: 3, max: 5 }, loadReference: { mode: "external_weight", value: 100, unit: "lb" }, guidance: { cues: ["Keep feet planted.", "Lower with control."], video: { title: "Bench technique", source: "Approved coach", url: "https://www.youtube.com/watch?v=fixture", startSeconds: 42 } } };
function memory(count = 3, band = false): ExerciseMemory {
  const sets = Array.from({ length: count }, (_, index) => ({ setNumber: index + 1, loadMode: band ? "named_band_assistance" as const : "external_weight" as const, loadValue: band ? null : [100, 110, 105][index % 3], loadUnit: band ? null : "lb" as const, bandLabel: band ? "Long named assistance band with descriptive resistance" : null, reps: 5, leftReps: null, rightReps: null, rir: 2, variation: null }));
  return { lastExposure: { date: "2026-09-01", blockId: "previous", sets }, record: band ? null : { kind: "heaviest", date: "2026-08-10", set: { ...sets[0], loadValue: 155, reps: 3 } } };
}
function fixture(evidence = memory()): TrainingBlock {
  return { id: "mock", dayId: "day", blockKey: "upper_a", name: "Upper A", kind: "strength", status: "in_progress", category: "main", required: true, estimatedMinutes: 45, summary: "Strength", startedAt: new Date().toISOString(), completedAt: null, note: null, replacement: null, prescription: { activities: [bench] }, actual: { sets: [], activities: [] }, previousPerformance: null, exerciseMemory: { bench: evidence }, exerciseLibrary: [bench], prescriptionRevision: 0, daySlotId: "upper_a", dayProvenance: { kind: "prescribed" }, schedule: { role: "movable_bundle", plannedDate: "2026-09-08", scheduledDate: "2026-09-08", adjusted: false } };
}

test("Rest correction retains failed values, uses one row, and returns to the same live clock", async ({ page }) => {
  const when = new Date(); await page.clock.install({ time: when }); await page.clock.pauseAt(when);
  const block = fixture(); let correctionFails = true; let writes = 0;
  await page.route("**/api/blocks/mock", (route) => route.fulfill({ json: { block, date: "2026-09-08", program: { isCalibration: false } } }));
  await page.route("**/api/sets", async (route) => {
    const input = route.request().postDataJSON(); writes++;
    if (input.id && "loadValue" in input && correctionFails) { correctionFails = false; await route.fulfill({ status: 503, json: { error: { code: "SERVICE_UNAVAILABLE", message: "Try again." } } }); return; }
    const existing = block.actual.sets.find((set) => set.id === input.id);
    const set: SetEntry = { id: input.id ?? 1, blockId: "mock", exerciseKey: "bench", setNumber: 1, loadMode: "external_weight", loadValue: 100, loadUnit: "lb", bandLabel: null, reps: 5, leftReps: null, rightReps: null, rir: null, restSeconds: null, details: {}, completedAt: when.toISOString(), ...existing, ...input };
    block.actual.sets = [set]; await route.fulfill({ json: { set, prescribedRestSeconds: 120 } });
  });
  await page.goto("/workout/mock");
  await expect(page.getByLabel("Load", { exact: true })).toHaveValue("100");
  await expect(page.getByText(/Heaviest recorded.*155/)).toBeVisible();
  await page.getByRole("button", { name: "Complete set 1", exact: true }).click();
  const rest = page.getByRole("complementary", { name: "Rest timer" });
  await expect(rest).toBeVisible();
  const originalTimer = structuredClone(block.actual.sets[0].details.restTimer);
  await page.clock.fastForward(20_000);
  await rest.getByRole("button", { name: "Edit Bench press, set 1", exact: true }).click();
  const correction = page.getByRole("dialog");
  await expect(correction.getByText("Rest running · 01:40")).toBeVisible();
  await correction.getByLabel("Load", { exact: true }).fill("120");
  await correction.getByRole("button", { name: "Add comment", exact: true }).click();
  await correction.getByLabel("Comment", { exact: true }).fill("Corrected load");
  await correction.getByRole("button", { name: "Save set 1 changes", exact: true }).click();
  await expect(correction.getByRole("alert")).toContainText("not saved");
  await expect(correction.getByLabel("Load", { exact: true })).toHaveValue("120");
  await expect(correction.getByRole("textbox", { name: "Comment", exact: true })).toHaveValue("Corrected load");
  await page.clock.fastForward(10_000);
  await expect(correction.getByText("Rest running · 01:30")).toBeVisible();
  await correction.getByRole("button", { name: "Save set 1 changes", exact: true }).click();
  await expect(correction).toHaveCount(0); await expect(rest.getByText("01:30", { exact: true })).toBeVisible();
  expect(block.actual.sets).toHaveLength(1); expect(block.actual.sets[0].loadValue).toBe(120); expect(block.actual.sets[0].details.restTimer).toEqual(originalTimer); expect(writes).toBe(3);
  await page.getByRole("button", { name: "Use for next set", exact: true }).click();
  await rest.getByRole("button", { name: "Start next set", exact: true }).click();
  await expect(page.getByLabel("Load", { exact: true })).toHaveValue("120");
  await expect(page.getByLabel("RIR", { exact: true })).toHaveValue("");
});

test("evidence reflows at phone widths, with passive progress and deliberate technique navigation", async ({ page }) => {
  let block = fixture(memory(4));
  await page.route("**/api/blocks/mock", (route) => route.fulfill({ json: { block, date: "2026-09-08", program: { isCalibration: false } } }));
  for (const [width, height] of [[375, 667], [390, 844], [430, 932], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    for (const [count, band] of [[4, false], [5, false], [3, true]] as const) {
      block = fixture(memory(count, band)); await page.goto("/workout/mock");
      await expect(page.locator(".memory-heading")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await expect(page.locator(".exercise-progress button")).toHaveCount(0);
      await expect(page.locator(".memory-grid")).toHaveCount(count < 5 && !band ? 1 : 0);
      await expect(page.locator(".memory-list")).toHaveCount(count >= 5 || band ? 1 : 0);
      const primary = page.getByRole("button", { name: "Complete set 1", exact: true }); await primary.scrollIntoViewIfNeeded(); await expect(primary).toBeInViewport();
      if (width === 390 && count === 4 && !band) await page.screenshot({ path: `${screenshotRoot}/workout-memory-mobile.png` });
    }
  }
  block = fixture(memory(4));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/workout/mock");
  await page.getByRole("button", { name: "Technique", exact: true }).click();
  await expect(page.getByText("Keep feet planted.")).toBeVisible();
  const watch = page.getByRole("link", { name: /Watch Bench technique by Approved coach/ });
  await expect(watch).toHaveAttribute("target", "_blank"); await expect(watch).toHaveAttribute("rel", "noopener noreferrer"); await expect(watch).toHaveAttribute("href", /t=42s/);
  await expect(page.locator("iframe")).toHaveCount(0); await expect(page.locator(".button.primary")).toHaveCount(1);
  await page.screenshot({ path: `${screenshotRoot}/workout-technique-mobile.png` });
});

test("Workout details add, edit, move, remove, replace and skip use the session API", async ({ page }) => {
  await page.goto("/?date=2026-10-15");
  await page.getByRole("button", { name: "Start Upper B", exact: true }).click();
  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  await page.screenshot({ path: `${screenshotRoot}/workout-details-mobile.png` });
  await page.getByRole("button", { name: "+ Add exercise", exact: true }).click();
  await page.getByLabel("Search exercises", { exact: true }).fill("Bench press");
  await page.getByRole("button", { name: /Bench press/ }).click();
  await page.getByLabel("Sets", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Add to workout", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Workout details", exact: true })).toContainText("Added today");
  await page.getByRole("button", { name: "More actions for Bench press", exact: true }).click();
  await page.getByRole("button", { name: "Edit this workout’s prescription", exact: true }).click();
  await page.getByLabel("Sets", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Save workout change", exact: true }).click();
  await page.getByRole("button", { name: "More actions for Bench press", exact: true }).click();
  await page.getByRole("button", { name: "Move earlier", exact: true }).click();
  await page.getByRole("button", { name: "More actions for Bench press", exact: true }).click();
  await page.getByRole("button", { name: "Remove exercise", exact: true }).click();
  await expect(page.getByRole("button", { name: "More actions for Bench press", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "More actions for Incline dumbbell press", exact: true }).click();
  await page.getByRole("button", { name: "Change exercise", exact: true }).click();
  await page.getByLabel("Search exercises", { exact: true }).fill("Bench press");
  await page.getByRole("button", { name: /Bench press/ }).click();
  await page.getByLabel("Reason (optional)", { exact: true }).fill("Bench occupied");
  await page.getByRole("button", { name: "Save workout change", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Replaced Incline dumbbell press · Bench occupied");
  await page.screenshot({ path: `${screenshotRoot}/workout-details-replaced-mobile.png` });
  await page.getByRole("button", { name: "More actions for Bench press", exact: true }).click();
  await page.getByRole("button", { name: "Skip this exercise", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Skipped");
});

test("prescribed rest, added sets, and replacement during rest preserve recorded evidence", async ({ page, request }) => {
  const when = new Date(); await page.clock.install({ time: when }); await page.clock.pauseAt(when);
  await page.goto("/?date=2026-10-01");
  await page.getByRole("button", { name: "Start Upper B", exact: true }).click();
  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  await page.getByRole("button", { name: "More actions for Incline dumbbell press", exact: true }).click();
  await page.getByRole("button", { name: "Edit this workout’s prescription", exact: true }).click();
  await page.getByLabel("Rest (seconds)", { exact: true }).fill("45");
  await page.getByRole("button", { name: "Save workout change", exact: true }).click();
  await page.getByRole("button", { name: "Go to Incline dumbbell press", exact: true }).click();
  await page.getByLabel("Load", { exact: true }).fill("40");
  await page.getByRole("button", { name: "Complete set 1", exact: true }).click();
  const rest = page.getByRole("complementary", { name: "Rest timer" });
  await expect(rest.getByText("00:45", { exact: true })).toBeVisible();
  await page.clock.fastForward(10_000);
  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  await page.getByRole("button", { name: "More actions for Incline dumbbell press", exact: true }).click();
  await page.getByRole("button", { name: "+ Add set", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Workout updated");
  await page.getByRole("button", { name: "More actions for Incline dumbbell press", exact: true }).click();
  await page.getByRole("button", { name: "Replace remaining work", exact: true }).click();
  await page.getByLabel("Search exercises", { exact: true }).fill("Bench press");
  await page.getByRole("button", { name: /Bench press/ }).click();
  await page.getByLabel("Remaining sets", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Save workout change", exact: true }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(rest.getByText("00:35", { exact: true })).toBeVisible();
  await expect(rest).toContainText("Bench press");
  const blockId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)!);
  const saved = (await (await request.get(`/api/blocks/${encodeURIComponent(blockId)}`)).json()).block as TrainingBlock;
  expect(saved.actual.sets).toHaveLength(1); expect(saved.actual.sets[0].exerciseKey).toBe("incline_dumbbell_press");
  expect(saved.sessionPrescription?.slots.find((slot) => slot.slotId === "incline_dumbbell_press")?.provenance).toMatchObject({ kind: "replacement", replacedAfterCompletedSets: 1 });
  await rest.getByRole("button", { name: "Edit Incline dumbbell press, set 1", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Rest running · 00:35");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await rest.getByRole("button", { name: "Start next exercise", exact: true }).click();
  await expect(page.getByRole("form", { name: "Bench press set 1", exact: true })).toBeVisible();
});

test("editing rest alone preserves a ranged set prescription", async ({ page, request }) => {
  await page.goto("/?date=2026-10-29");
  await page.getByRole("button", { name: "Start Upper B", exact: true }).click();
  await expect(page.getByRole("button", { name: "Done warming up", exact: true })).toBeVisible();
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)!);
  const url = `/api/blocks/${encodeURIComponent(id)}`;
  const original = (await (await request.get(url)).json()).block as TrainingBlock;
  const slot = original.sessionPrescription!.slots.find((entry) => entry.effective.sets?.min !== entry.effective.sets?.max)!;

  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  await page.getByRole("button", { name: `More actions for ${slot.effective.name}`, exact: true }).click();
  await page.getByRole("button", { name: "Edit this workout’s prescription", exact: true }).click();
  await page.getByLabel("Rest (seconds)", { exact: true }).fill("75");
  await page.getByRole("button", { name: "Save workout change", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Workout updated");

  const updated = (await (await request.get(url)).json()).block as TrainingBlock;
  const updatedSlot = updated.sessionPrescription!.slots.find((entry) => entry.slotId === slot.slotId)!;
  expect(updatedSlot.effective.sets).toEqual(slot.effective.sets);
  expect(updatedSlot.effective.restSeconds).toBe(75);
});

test("non-strength activities keep their activity entry and have no exercise modification controls", async ({ page }) => {
  const block = fixture(); block.kind = "cardio"; block.blockKey = "easy_run"; block.prescription.activities = [{ key: "run", name: "Easy run", type: "run", optional: false, durationSeconds: 1800 }]; block.exerciseMemory = {};
  await page.route("**/api/blocks/mock", (route) => route.fulfill({ json: { block, date: "2026-09-08", program: { isCalibration: false } } }));
  await page.goto("/workout/mock");
  await expect(page.getByRole("form", { name: "Easy run", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  await expect(page.getByRole("button", { name: /More actions for/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Add exercise", exact: true })).toHaveCount(0);
});

test("a stale prescription submission refreshes the workout without replaying the edit", async ({ page, request }) => {
  await page.goto("/?date=2026-09-20");
  await page.getByRole("button", { name: /^Start Lower [AB]$/ }).click();
  await expect(page.getByRole("button", { name: "Done warming up", exact: true })).toBeVisible();
  await page.screenshot({ path: `${screenshotRoot}/lower-warmup-mobile.png` });
  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)!);
  const url = `/api/blocks/${encodeURIComponent(id)}`;
  const original = (await (await request.get(url)).json()).block as TrainingBlock;
  const slot = original.sessionPrescription!.slots.find((entry) => entry.effective.sets)!;
  await page.getByRole("button", { name: `More actions for ${slot.effective.name}`, exact: true }).click();
  await page.getByRole("button", { name: "Edit this workout’s prescription", exact: true }).click();
  await page.getByLabel("Sets", { exact: true }).fill("10");
  const otherTab = await request.patch(`${url}/prescription`, { data: { expectedRevision: original.prescriptionRevision, operation: { type: "update", slotId: slot.slotId, prescription: { restSeconds: 31 } } } });
  expect(otherTab.ok()).toBe(true);
  await page.getByRole("button", { name: "Save workout change", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Workout details", exact: true })).toContainText("Workout changed in another tab. Review the updated order.");
  const refreshed = (await (await request.get(url)).json()).block as TrainingBlock;
  const updated = refreshed.sessionPrescription!.slots.find((entry) => entry.slotId === slot.slotId)!;
  expect(updated.effective.restSeconds).toBe(31); expect(updated.effective.sets).toEqual(slot.effective.sets);
});

test("an unconfirmed prescription request must refresh before another mutation is sent", async ({ page }) => {
  const block = fixture(); block.exerciseLibrary = [{ ...bench, key: "incline", name: "Incline press" }];
  let reads = 0, writes = 0, failedRecovery = false;
  await page.route("**/api/blocks/mock", async (route) => {
    reads++;
    if (writes > 0 && !failedRecovery) { failedRecovery = true; await route.fulfill({ status: 503, json: { error: { message: "Offline" } } }); return; }
    await route.fulfill({ json: { block, date: "2026-09-08", program: { isCalibration: false } } });
  });
  await page.route("**/api/blocks/mock/prescription", async (route) => { writes++; await route.fulfill({ status: 503, json: { error: { message: "Response unavailable" } } }); });
  await page.goto("/workout/mock");
  await page.getByRole("button", { name: "Workout details", exact: true }).click();
  const initialReads = reads;
  await page.getByRole("button", { name: "+ Add exercise", exact: true }).click();
  await page.getByRole("button", { name: /Incline press/ }).click();
  await page.getByRole("button", { name: "Add to workout", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Could not confirm the workout change");
  await page.getByRole("button", { name: "Add to workout", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Workout details", exact: true })).toContainText("Workout refreshed");
  expect(writes).toBe(1); expect(reads).toBe(initialReads + 2);
});
