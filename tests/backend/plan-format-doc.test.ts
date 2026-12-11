import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { validatePlan } from "@/lib/server/plan-validation";

import { customPlanInput } from "../fixtures/custom-plan";
import { queuePlanInput } from "../fixtures/queue-plan";

/** Every complete plan printed in PLAN-FORMAT.md: a ```json block with a top-level `id`. */
function documentedPlans(): Array<Record<string, unknown>> {
  const text = readFileSync(path.join(process.cwd(), "docs", "PLAN-FORMAT.md"), "utf8");
  return [...text.matchAll(/```json\n([\s\S]*?)\n```/g)]
    .map((match) => JSON.parse(match[1]) as Record<string, unknown>)
    .filter((value) => typeof value.id === "string");
}

test("the plans printed in PLAN-FORMAT.md are the tested fixtures and pass the validator", () => {
  const plans = documentedPlans();
  const weekly = plans.find((plan) => plan.id === customPlanInput.id);
  const queue = plans.find((plan) => plan.id === queuePlanInput.id);
  assert.deepEqual(weekly, JSON.parse(JSON.stringify(customPlanInput)), "the weekly example is tests/fixtures/custom-plan.ts");
  assert.deepEqual(queue, JSON.parse(JSON.stringify(queuePlanInput)), "the queue example is tests/fixtures/queue-plan.ts");
  for (const plan of plans) assert.ok(validatePlan(plan), String(plan.id));
});
