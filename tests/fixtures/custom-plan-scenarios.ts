import assert from "node:assert/strict";

import type { BlockOnePlan } from "@/data/block-1";
import type { BlockMutationInput, DayWorkoutMutationInput, DayWorkoutPrescription, HistoryResponse, TodayResponse, TrainingBlock, WeekAdjustmentInput, WeekAdjustmentResponse, WeekScheduleResponse, WeeklyReportResponse } from "@/lib/contracts";

import { CUSTOM_WEEK, customPlanInput } from "./custom-plan";
import { queuePlanInput, sportExtra } from "./queue-plan";

/** The repository operations the scenarios need, so the same behaviour is asserted for SQLite and PostgreSQL. */
export interface PlanRepository {
  publish(plan: unknown): Promise<{ program: BlockOnePlan }>;
  today(date: string): Promise<TodayResponse>;
  mutate(blockId: string, input: BlockMutationInput): Promise<TodayResponse>;
  week(weekStart: string): Promise<WeekScheduleResponse>;
  adjust(input: WeekAdjustmentInput): Promise<WeekAdjustmentResponse>;
  history(): Promise<HistoryResponse>;
  editDay(date: string, input: DayWorkoutMutationInput): Promise<TodayResponse>;
  block(blockId: string): Promise<{ block: TrainingBlock; date: string }>;
  report(from: string, to: string): Promise<WeeklyReportResponse>;
  /** One day of the full export, reduced to what both repositories' export shapes share. */
  exportDay(date: string): Promise<{ blockKeys: string[]; workoutPrescription: DayWorkoutPrescription | null } | null>;
}

const keys = (today: TodayResponse) => [today.mainBlock, ...today.laterBlocks, ...today.optionalBlocks, ...today.completedBlocks].filter(Boolean).map((block) => block!.blockKey).sort();

async function complete(repository: PlanRepository, date: string): Promise<string> {
  const block = (await repository.today(date)).mainBlock;
  assert.ok(block, `no open main workout on ${date}`);
  await repository.mutate(block.id, { action: "start" });
  await repository.mutate(block.id, { action: "complete" });
  return block.blockKey;
}

export async function customPlanRunsOnItsOwnDays(repository: PlanRepository): Promise<void> {
  const { program } = await repository.publish(customPlanInput);
  assert.equal(program.id, customPlanInput.id);

  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.sunday)), []);
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.monday)), ["mobility", "push"]);
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.tuesday)), []);
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.wednesday)), ["pull_heavy"]);
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.friday)), ["legs"]);
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.saturday)), ["mobility"]);
  const monday = await repository.today(CUSTOM_WEEK.monday);
  assert.equal(monday.program.name, "Push Pull Legs");
  assert.equal(monday.program.weekNumber, 1);
  assert.equal(monday.progress.requiredTotal, 2);
}

export async function threeWayRotationAdvancesOnCompletion(repository: PlanRepository): Promise<void> {
  await repository.publish(customPlanInput);
  assert.equal(await complete(repository, CUSTOM_WEEK.wednesday), "pull_heavy");
  // Completing other workouts does not advance the rotation.
  assert.equal(await complete(repository, CUSTOM_WEEK.friday), "legs");
  assert.equal(await complete(repository, CUSTOM_WEEK.nextWednesday), "pull_volume");
  assert.equal(await complete(repository, CUSTOM_WEEK.thirdWednesday), "pull_speed");
  assert.equal(await complete(repository, CUSTOM_WEEK.fourthWednesday), "pull_heavy");
  // A recorded rotation workout keeps its identity when read back.
  assert.deepEqual((await repository.today(CUSTOM_WEEK.nextWednesday)).completedBlocks.map((block) => block.blockKey), ["pull_volume"]);
  assert.deepEqual((await repository.today(CUSTOM_WEEK.thirdWednesday)).completedBlocks.map((block) => block.blockKey), ["pull_speed"]);
}

/** Requires "today" to be 2026-12-13 so the week's later days can still be swapped. */
export async function swapsFollowThePlansMovementRules(repository: PlanRepository): Promise<void> {
  await repository.publish(customPlanInput);
  const before = await repository.week(CUSTOM_WEEK.sunday);
  assert.deepEqual(before.days.filter((day) => day.canSwap).map((day) => day.dayName), ["Monday", "Wednesday", "Friday"]);
  assert.equal(before.days.find((day) => day.dayName === "Saturday")?.unavailableReason, "fixed_day");
  assert.equal(before.days.find((day) => day.dayName === "Wednesday")?.movableBundle?.mainBlockKey, "pull_heavy");

  const swapped = await repository.adjust({ action: "swap", weekStart: CUSTOM_WEEK.sunday, fromDate: CUSTOM_WEEK.monday, toDate: CUSTOM_WEEK.wednesday, expectedRevision: 0 });
  assert.deepEqual(swapped.changedDates, [CUSTOM_WEEK.monday, CUSTOM_WEEK.wednesday]);
  // The rotation workout moves to Monday; Monday's date-bound mobility stays put.
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.monday)), ["mobility", "pull_heavy"]);
  assert.deepEqual(keys(await repository.today(CUSTOM_WEEK.wednesday)), ["push"]);
  const moved = (await repository.today(CUSTOM_WEEK.monday)).mainBlock!;
  assert.equal(moved.schedule.plannedDate, CUSTOM_WEEK.wednesday);
  assert.equal(moved.schedule.adjusted, true);

  // Completing the moved rotation workout still advances the rotation for next week.
  assert.equal(await complete(repository, CUSTOM_WEEK.monday), "pull_heavy");
  assert.equal((await repository.today(CUSTOM_WEEK.nextWednesday)).mainBlock?.blockKey, "pull_volume");

  await assert.rejects(repository.adjust({ action: "swap", weekStart: CUSTOM_WEEK.sunday, fromDate: CUSTOM_WEEK.friday, toDate: CUSTOM_WEEK.saturday, expectedRevision: 1 }), /fixed and cannot be swapped/);
  await assert.rejects(repository.adjust({ action: "undo", weekStart: CUSTOM_WEEK.sunday, expectedRevision: 1 }), /training started or was recorded/);
}

export async function revisingAPlanKeepsRecordedDaysAndUpdatesUntouchedOnes(repository: PlanRepository): Promise<void> {
  await repository.publish(customPlanInput);
  assert.equal(await complete(repository, CUSTOM_WEEK.friday), "legs");
  // A week swap stores next week's Monday and Wednesday without any recorded work.
  await repository.adjust({ action: "swap", weekStart: "2026-12-20", fromDate: "2026-12-21", toDate: "2026-12-23", expectedRevision: 0 });
  assert.deepEqual(keys(await repository.today("2026-12-21")), ["mobility", "pull_heavy"]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const revised = structuredClone(customPlanInput) as any;
  const legs = revised.schedule.friday[0];
  revised.id = "ppl-2026-12-13-v2";
  revised.version = "v2";
  revised.schedule.friday = [{ ...legs, key: "legs_heavy", name: "Legs (heavy)", summary: "Legs (heavy)" }];
  revised.movement = { ...revised.movement, friday: ["legs_heavy"] };
  const { program } = await repository.publish(revised);
  assert.equal(program.version, "v2");

  // Recorded work keeps the plan it was trained under.
  const recorded = await repository.today(CUSTOM_WEEK.friday);
  assert.deepEqual(recorded.completedBlocks.map((block) => block.blockKey), ["legs"]);
  assert.equal(recorded.program.version, "v1");
  assert.deepEqual((await repository.history()).days.map((day) => day.date), [CUSTOM_WEEK.friday]);
  // Untouched days follow the new plan, including ones the old plan's swap had stored.
  assert.deepEqual(keys(await repository.today("2026-12-25")), ["legs_heavy"]);
  assert.equal((await repository.today("2026-12-25")).program.version, "v2");
  assert.deepEqual(keys(await repository.today("2026-12-21")), ["mobility", "push"], "the old plan's swap does not carry over");

  // Saving the same plan again changes nothing; reusing its id for different content is refused.
  assert.equal((await repository.publish(revised)).program.version, "v2");
  await assert.rejects(repository.publish({ ...revised, name: "Renamed" }), /never rewritten/);
  await assert.rejects(repository.publish({ ...revised, id: "ppl-v3", startsOn: "2026-12-14" }), /startsOn must be a Sunday/);
  assert.equal((await repository.today("2026-12-25")).program.version, "v2");
}

const codeOf = (error: unknown) => (error as { code?: string }).code;
/** The fixture plan revised under a new id: Friday's Legs becomes Legs (heavy). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const revisedPlan = (): any => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const revised = structuredClone(customPlanInput) as any;
  revised.id = "ppl-2026-12-13-v2";
  revised.version = "v2";
  revised.schedule.friday = [{ ...revised.schedule.friday[0], key: "legs_heavy", name: "Legs (heavy)", summary: "Legs (heavy)" }];
  revised.movement = { ...revised.movement, friday: ["legs_heavy"] };
  return revised;
};

/** Every workout the plan defines, rotation variants included, can be started and gets a session prescription. */
export async function everyWorkoutOfAPlanCanBeStarted(repository: PlanRepository): Promise<void> {
  await repository.publish({ ...customPlanInput, pinnedVariants: { "2026-12-23": "pull_volume", "2026-12-30": "pull_speed" } });
  const started = new Set<string>();
  for (const date of [CUSTOM_WEEK.monday, CUSTOM_WEEK.wednesday, CUSTOM_WEEK.friday, CUSTOM_WEEK.saturday, CUSTOM_WEEK.nextWednesday, CUSTOM_WEEK.thirdWednesday]) {
    const today = await repository.today(date);
    for (const block of [today.mainBlock, ...today.laterBlocks, ...today.optionalBlocks].filter((item) => item !== null)) {
      const after = await repository.mutate(block.id, { action: "start" });
      const startedBlock = [after.mainBlock, ...after.laterBlocks, ...after.optionalBlocks].find((item) => item?.blockKey === block.blockKey);
      assert.equal(startedBlock?.status, "in_progress", `${block.blockKey} on ${date}`);
      assert.ok(startedBlock?.sessionPrescription, `${block.blockKey} on ${date} has a session prescription`);
      started.add(block.blockKey);
    }
  }
  assert.deepEqual([...started].sort(), ["legs", "mobility", "pull_heavy", "pull_speed", "pull_volume", "push"]);
}

/** On a rotation day that cannot be swapped, the week strip names the variant Today shows. */
export async function aFixedRotationDayShowsTheSameVariantInTheWeekAndToday(repository: PlanRepository): Promise<void> {
  await repository.publish({ ...customPlanInput, movement: { monday: ["push"], friday: ["legs"] } });
  assert.equal(await complete(repository, CUSTOM_WEEK.wednesday), "pull_heavy");
  const wednesday = await repository.today(CUSTOM_WEEK.nextWednesday);
  assert.deepEqual(keys(wednesday), ["pull_volume"]);
  for (const schedule of [wednesday.weekSchedule, await repository.week("2026-12-20")]) {
    const day = schedule.days.find((item) => item.date === CUSTOM_WEEK.nextWednesday)!;
    assert.equal(day.unavailableReason, "fixed_day");
    assert.deepEqual(day.anchoredBlocks.map((block) => block.key), ["pull_volume"]);
    assert.equal(day.focus, "Pull (volume)");
  }
}

/**
 * A revision whose plan starts later keeps the old plan's stored days before
 * that start, and a date with no stored day before it is reported as such.
 */
export async function aRevisionStartingLaterKeepsEarlierDaysOnTheOldPlan(repository: PlanRepository): Promise<void> {
  await repository.publish(customPlanInput);
  await repository.adjust({ action: "swap", weekStart: "2026-12-20", fromDate: "2026-12-21", toDate: "2026-12-23", expectedRevision: 0 });
  await repository.publish({ ...revisedPlan(), startsOn: "2026-12-27" });

  const monday = await repository.today("2026-12-21");
  assert.equal(monday.program.version, "v1", "a stored day before the new plan starts keeps its plan");
  assert.deepEqual(keys(monday), ["mobility", "pull_heavy"]);
  await assert.rejects(repository.today("2026-12-22"), (error) => codeOf(error) === "BEFORE_PROGRAM_START" && /before the active program starts/.test((error as Error).message));
  assert.equal((await repository.today("2027-01-01")).program.version, "v2");
  assert.deepEqual(keys(await repository.today("2027-01-01")), ["legs_heavy"]);
}

/** A day still on another plan sits in the displayed week but cannot be swapped or undone. */
export async function aDayOnAnotherPlanCannotBeSwappedOrUndone(repository: PlanRepository): Promise<void> {
  await repository.publish(customPlanInput);
  await repository.adjust({ action: "swap", weekStart: "2026-12-20", fromDate: "2026-12-21", toDate: "2026-12-23", expectedRevision: 0 });
  // A revision releases the swapped days; under it, Monday's date-bound mobility is started.
  await repository.publish(revisedPlan());
  const mobility = (await repository.today("2026-12-21")).laterBlocks.find((block) => block.blockKey === "mobility")!;
  await repository.mutate(mobility.id, { action: "start" });
  // Switching back to v1 keeps that recorded day on v2. v1's earlier swap is still there to undo.
  await repository.publish(customPlanInput);

  const week = await repository.week("2026-12-20");
  const monday = week.days.find((day) => day.date === "2026-12-21")!;
  assert.equal(monday.canSwap, false);
  assert.equal(monday.unavailableReason, "other_plan");
  assert.equal(week.days.find((day) => day.date === "2026-12-25")?.canSwap, true, "days on the displayed plan stay swappable");
  assert.equal(week.undo?.canUndo, false);
  assert.equal(week.undo?.unavailableReason, "other_plan");
  assert.equal((await repository.today("2026-12-22")).weekSchedule.days.find((day) => day.date === "2026-12-21")?.unavailableReason, "other_plan");

  await assert.rejects(repository.adjust({ action: "swap", weekStart: "2026-12-20", fromDate: "2026-12-21", toDate: "2026-12-25", expectedRevision: week.revision }), /follows a different plan and cannot be swapped/);
  await assert.rejects(repository.adjust({ action: "undo", weekStart: "2026-12-20", expectedRevision: week.revision }), /Undo is no longer available because a date follows a different plan/);
  assert.equal((await repository.today("2026-12-21")).program.version, "v2");
}

/** The plan the app returns can be saved again under a new id. */
export async function aPlanReadFromTheAppCanBeSavedAgain(repository: PlanRepository): Promise<void> {
  const { program } = await repository.publish(customPlanInput);
  assert.ok(program.schedule.monday[0].activities[0].baseline, "the app returns exercises with a baseline");
  const { program: copy } = await repository.publish({ ...program, id: "ppl-copy", version: "copy" });
  assert.equal(copy.id, "ppl-copy");
  assert.deepEqual({ ...copy, id: program.id, version: program.version }, program);
  // Saving it again unchanged is not a conflict.
  assert.equal((await repository.publish(copy)).program.id, "ppl-copy");
}

// ---------------------------------------------------------------------------
// Queue plans: workouts with no fixed weekday, next-up by longest since done.
// ---------------------------------------------------------------------------

/** Moves the profile's "today" (both repositories read it through planToday). The runners clear it after each test. */
const pinToday = (date: string) => { process.env.TRAINING_LOG_TEST_TODAY = date; };
const queueBlock = (key: string, name: string) => ({ key, name, required: true });
/** The queue workouts an exported day holds; whether its fixed Mobility row was stored too depends on how the day was materialized. */
const exportedQueueKeys = async (repository: PlanRepository, date: string) => (await repository.exportDay(date))?.blockKeys.filter((key) => key !== "mobility");
const requiredByDate = (report: WeeklyReportResponse) => report.sessions.flatMap((session) => session.blocks.filter((block) => block.required).map((block) => `${session.date}:${block.blockKey}:${block.status}`));

export async function aQueueShowsTheNextWorkoutTodayAndNothingOnUntrainedPastDays(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-15");
  await repository.publish(queuePlanInput);

  const today = await repository.today("2026-12-15");
  assert.equal(today.mainBlock?.blockKey, "push");
  assert.deepEqual(keys(today), ["mobility", "push"]);
  assert.deepEqual(today.progress, { requiredCompleted: 0, requiredTotal: 1 });
  assert.ok(today.workoutLibrary.some((entry) => entry.key === "legs"), "every queue workout can be chosen for a day");

  const untrained = await repository.today("2026-12-14");
  assert.deepEqual(keys(untrained), ["mobility"], "an untrained past day has no queue workout");
  assert.equal(untrained.progress.requiredTotal, 0);
  // A future date previews what would be next if nothing changes before then.
  assert.equal((await repository.today("2026-12-17")).mainBlock?.blockKey, "push");

  const report = await repository.report("2026-12-13", "2026-12-19");
  assert.deepEqual(requiredByDate(report), ["2026-12-15:push:not_started"], "only today's next workout is required work this week");
  assert.deepEqual(report.requiredSummary, { not_started: 1, in_progress: 0, complete: 0, partial: 0, skipped: 0, replaced: 0, total: 1 });

  for (const schedule of [today.weekSchedule, await repository.week("2026-12-13")]) {
    assert.deepEqual(schedule.days.map((day) => [day.dayName, day.queue?.status, day.focus]), [
      ["Sunday", "none", "Rest"], ["Monday", "none", "Rest"], ["Tuesday", "next", "Push"],
      ["Wednesday", "open", "Open"], ["Thursday", "open", "Open"], ["Friday", "open", "Open"], ["Saturday", "open", "Open"],
    ]);
    assert.deepEqual(schedule.days[2].queue?.blocks, [queueBlock("push", "Push")]);
    assert.ok(schedule.days.every((day) => !day.canSwap && day.unavailableReason === "queue_plan" && day.movableBundle === null));
    assert.ok(schedule.days.every((day) => day.anchoredBlocks.map((block) => block.key).join() === "mobility"));
    assert.equal(schedule.undo, null);
  }
  await assert.rejects(
    repository.adjust({ action: "swap", weekStart: "2026-12-13", fromDate: "2026-12-16", toDate: "2026-12-17", expectedRevision: 0 }),
    /queue plan.*cannot be swapped/,
  );
}

export async function aCompletedQueueWorkoutEndsTheDayAndTheNextDayMovesOn(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-14");
  await repository.publish(queuePlanInput);
  assert.equal(await complete(repository, "2026-12-14"), "push");

  const done = await repository.today("2026-12-14");
  assert.equal(done.mainBlock, null, "the day is done");
  assert.deepEqual(keys(done), ["mobility", "push"], "no further queue workout appears that day");
  assert.deepEqual(done.progress, { requiredCompleted: 1, requiredTotal: 1 });
  assert.deepEqual(done.weekSchedule.days.find((day) => day.date === "2026-12-14")?.queue, { status: "stored", blocks: [queueBlock("push", "Push")] });

  // A second session is added by hand, and counts once it is complete.
  const added = await repository.editDay("2026-12-14", { expectedRevision: done.dayWorkoutRevision, operation: { type: "add", workoutKey: "legs" } });
  const legs = added.optionalBlocks.find((block) => block.blockKey === "legs");
  assert.equal(legs?.dayProvenance.kind, "added");
  await repository.mutate(legs!.id, { action: "start" });
  await repository.mutate(legs!.id, { action: "complete" });

  pinToday("2026-12-15");
  assert.equal((await repository.today("2026-12-15")).mainBlock?.blockKey, "pull", "never-done Pull comes first");
  assert.deepEqual((await repository.today("2026-12-14")).completedBlocks.map((block) => block.blockKey).sort(), ["legs", "push"]);
  assert.equal(await complete(repository, "2026-12-15"), "pull");
  pinToday("2026-12-16");
  assert.equal((await repository.today("2026-12-16")).mainBlock?.blockKey, "push", "Push and Legs were both last done on the 14th; list order breaks the tie");
}

export async function choosingADifferentQueueWorkoutFollowsLongestSinceDone(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-14");
  await repository.publish(queuePlanInput);
  assert.equal(await complete(repository, "2026-12-14"), "push");
  pinToday("2026-12-15");
  assert.equal(await complete(repository, "2026-12-15"), "pull");
  pinToday("2026-12-16");
  const day = await repository.today("2026-12-16");
  assert.equal(day.mainBlock?.blockKey, "legs");

  const changed = await repository.editDay("2026-12-16", { expectedRevision: day.dayWorkoutRevision, operation: { type: "replace", slotId: day.mainBlock!.daySlotId, workoutKey: "push" } });
  assert.equal(changed.mainBlock?.blockKey, "push");
  assert.equal(changed.mainBlock?.dayProvenance.kind, "replacement");
  assert.equal(changed.mainBlock?.dayProvenance.kind === "replacement" && changed.mainBlock.dayProvenance.replacedBlockKey, "legs");
  assert.equal(changed.mainBlock?.schedule.role, "date_bound");
  assert.equal(await complete(repository, "2026-12-16"), "push");

  pinToday("2026-12-17");
  assert.equal((await repository.today("2026-12-17")).mainBlock?.blockKey, "legs", "Push, Pull, then Push again makes Legs next");

  // The chosen workout is what the day holds everywhere it is read back.
  const recorded = await repository.today("2026-12-16");
  assert.deepEqual(recorded.completedBlocks.map((block) => [block.blockKey, block.name, block.dayProvenance.kind]), [["push", "Push", "replacement"]]);
  const { block } = await repository.block(recorded.completedBlocks[0].id);
  assert.equal(block.name, "Push");
  assert.equal(block.dayProvenance.kind, "replacement");
  assert.deepEqual((await repository.history()).days.find((item) => item.date === "2026-12-16")?.blocks.filter((item) => item.required).map((item) => item.blockKey), ["push"]);
  const exported = await repository.exportDay("2026-12-16");
  assert.deepEqual(await exportedQueueKeys(repository, "2026-12-16"), ["push"]);
  assert.deepEqual(exported?.workoutPrescription?.slots.map((slot) => [slot.original?.key, slot.effective.key]).filter(([original]) => original !== "mobility"), [["legs", "push"]]);

  // Changing and then restoring a day leaves nothing behind: once past, the untrained day is empty.
  const thursday = await repository.today("2026-12-17");
  const swapped = await repository.editDay("2026-12-17", { expectedRevision: thursday.dayWorkoutRevision, operation: { type: "replace", slotId: thursday.mainBlock!.daySlotId, workoutKey: "pull" } });
  const restored = await repository.editDay("2026-12-17", { expectedRevision: swapped.dayWorkoutRevision, operation: { type: "restore", slotId: swapped.mainBlock!.daySlotId } });
  assert.equal(restored.mainBlock?.blockKey, "legs");
  assert.equal(restored.mainBlock?.dayProvenance.kind, "prescribed");
  pinToday("2026-12-18");
  assert.deepEqual(keys(await repository.today("2026-12-17")), ["mobility"]);
  assert.deepEqual(requiredByDate(await repository.report("2026-12-13", "2026-12-19")), [
    "2026-12-14:push:complete", "2026-12-15:pull:complete", "2026-12-16:push:complete", "2026-12-18:legs:not_started",
  ]);
}

export async function aPastQueueDayKeepsItsWorkoutAfterLaterCompletions(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-14");
  await repository.publish(queuePlanInput);
  for (const [date, expected] of [["2026-12-14", "push"], ["2026-12-15", "pull"], ["2026-12-16", "legs"], ["2026-12-17", "push"]] as const) {
    pinToday(date);
    assert.equal(await complete(repository, date), expected, date);
  }
  pinToday("2026-12-21");
  for (const [date, expected] of [["2026-12-14", "push"], ["2026-12-15", "pull"], ["2026-12-16", "legs"], ["2026-12-17", "push"]] as const) {
    assert.deepEqual((await repository.today(date)).completedBlocks.map((block) => block.blockKey), [expected], date);
  }
  const monday = await repository.today("2026-12-21");
  assert.equal(monday.mainBlock?.blockKey, "pull", "Pull was last done longest ago");

  // Skipping does not count as done.
  await repository.mutate(monday.mainBlock!.id, { action: "skip" });
  assert.deepEqual((await repository.today("2026-12-21")).completedBlocks.map((block) => [block.blockKey, block.status]), [["pull", "skipped"]]);
  pinToday("2026-12-22");
  assert.equal((await repository.today("2026-12-22")).mainBlock?.blockKey, "pull");

  assert.deepEqual((await repository.history()).days.map((day) => day.date), ["2026-12-21", "2026-12-17", "2026-12-16", "2026-12-15", "2026-12-14"]);
  const week = await repository.week("2026-12-13");
  assert.deepEqual(week.days.map((day) => [day.queue?.status, day.queue?.blocks.map((block) => block.key).join()]), [
    ["none", ""], ["stored", "push"], ["stored", "pull"], ["stored", "legs"], ["stored", "push"], ["none", ""], ["none", ""],
  ]);
  assert.deepEqual(await exportedQueueKeys(repository, "2026-12-15"), ["pull"]);
}

export async function switchingBetweenWeeklyAndQueuePlansKeepsRecordedDays(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-14");
  await repository.publish(customPlanInput);
  assert.equal(await complete(repository, "2026-12-14"), "push");
  // A week swap stores next week's Monday and Wednesday with nothing recorded.
  await repository.adjust({ action: "swap", weekStart: "2026-12-20", fromDate: "2026-12-21", toDate: "2026-12-23", expectedRevision: 0 });

  pinToday("2026-12-15");
  await repository.publish(queuePlanInput);
  const monday = await repository.today("2026-12-14");
  assert.equal(monday.program.id, customPlanInput.id, "a recorded day keeps the weekly plan");
  assert.deepEqual(monday.completedBlocks.map((block) => block.blockKey), ["push"]);
  const tuesday = await repository.today("2026-12-15");
  assert.equal(tuesday.program.id, queuePlanInput.id);
  assert.equal(tuesday.mainBlock?.blockKey, "pull", "Push done under the weekly plan has the same key, so it counts");
  const nextMonday = await repository.today("2026-12-21");
  assert.equal(nextMonday.program.id, queuePlanInput.id, "an untouched stored day follows the queue plan");
  assert.deepEqual(keys(nextMonday), ["mobility", "pull"]);
  assert.equal(await complete(repository, "2026-12-15"), "pull");

  pinToday("2026-12-16");
  await repository.publish(revisedPlan());
  const recorded = await repository.today("2026-12-15");
  assert.equal(recorded.program.id, queuePlanInput.id, "a recorded queue day keeps the queue plan");
  assert.deepEqual(recorded.completedBlocks.map((block) => block.blockKey), ["pull"]);
  assert.equal((await repository.today("2026-12-16")).program.version, "v2");
  assert.deepEqual(keys(await repository.today("2026-12-16")), ["pull_heavy"]);
  assert.deepEqual(keys(await repository.today("2026-12-18")), ["legs_heavy"]);
}

export async function aPlanWithoutAStartDateStartsOnTheDayItIsSaved(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-17");
  const { startsOn: _startsOn, ...undated } = queuePlanInput; // eslint-disable-line @typescript-eslint/no-unused-vars
  const { program } = await repository.publish({ ...undated, id: "ppl-queue-undated" });
  assert.equal(program.startsOn, "2026-12-13", "week 1 is the program week that holds the day it was saved");

  const today = await repository.today("2026-12-17");
  assert.equal(today.program.id, "ppl-queue-undated");
  assert.equal(today.program.weekNumber, 1);
  assert.equal(today.mainBlock?.blockKey, "push", "the queue starts on the day the plan is saved");
  assert.deepEqual(keys(await repository.today("2026-12-15")), ["mobility"], "an earlier day of that week has nothing to make up");
  assert.equal((await repository.today("2026-12-20")).program.weekNumber, 2);
}

export async function anExtraIsAddedOnlyOnTheDaysItHappens(repository: PlanRepository): Promise<void> {
  pinToday("2026-12-14");
  await repository.publish({ ...queuePlanInput, id: "ppl-queue-extras", extras: [sportExtra] });

  const monday = await repository.today("2026-12-14");
  assert.deepEqual(keys(monday), ["mobility", "push"], "an extra never appears on its own");
  assert.ok(monday.workoutLibrary.some((entry) => entry.key === "sport"), "an extra can be chosen whatever its kind");
  assert.ok((await repository.week("2026-12-13")).days.every((day) => !day.anchoredBlocks.some((block) => block.key === "sport")));
  await assert.rejects(
    repository.editDay("2026-12-14", { expectedRevision: monday.dayWorkoutRevision, operation: { type: "replace", slotId: monday.mainBlock!.daySlotId, workoutKey: "sport" } }),
    /training workout/,
    "an extra is added beside the day's workout, not in place of it",
  );

  const added = await repository.editDay("2026-12-14", { expectedRevision: monday.dayWorkoutRevision, operation: { type: "add", workoutKey: "sport" } });
  const sport = added.optionalBlocks.find((block) => block.blockKey === "sport");
  assert.equal(sport?.dayProvenance.kind, "added");
  assert.equal(added.mainBlock?.blockKey, "push", "the queue workout stays next");
  assert.deepEqual(added.progress, { requiredCompleted: 0, requiredTotal: 1 }, "an extra is never required work");
  await repository.mutate(sport!.id, { action: "start" });
  await repository.mutate(sport!.id, { action: "complete" });

  pinToday("2026-12-15");
  assert.equal((await repository.today("2026-12-15")).mainBlock?.blockKey, "push", "an extra does not move the queue on");
  assert.deepEqual((await repository.today("2026-12-14")).completedBlocks.map((block) => block.blockKey), ["sport"]);
}
