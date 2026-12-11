import assert from "node:assert/strict";

import type { BlockOnePlan } from "@/data/block-1";
import type { BlockMutationInput, HistoryResponse, TodayResponse, WeekAdjustmentInput, WeekAdjustmentResponse, WeekScheduleResponse } from "@/lib/contracts";

import { CUSTOM_WEEK, customPlanInput } from "./custom-plan";

/** The repository operations the scenarios need, so the same behaviour is asserted for SQLite and PostgreSQL. */
export interface PlanRepository {
  publish(plan: unknown): Promise<{ program: BlockOnePlan }>;
  today(date: string): Promise<TodayResponse>;
  mutate(blockId: string, input: BlockMutationInput): Promise<TodayResponse>;
  week(weekStart: string): Promise<WeekScheduleResponse>;
  adjust(input: WeekAdjustmentInput): Promise<WeekAdjustmentResponse>;
  history(): Promise<HistoryResponse>;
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
