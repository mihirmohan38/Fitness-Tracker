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
