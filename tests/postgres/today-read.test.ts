import assert from "node:assert/strict";
import test from "node:test";

import {
  getTodayWithSql,
  type ProductionQueryLabel,
} from "@/lib/server/production-data";

import { hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const hydrationLabels = new Set<ProductionQueryLabel>([
  "week-block-state",
  "current-evidence",
  "prior-evidence",
]);

test("Today hydrates current and prior evidence in three bounded queries", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    const previous = await getTodayWithSql("2026-09-07", sql);
    assert.ok(previous.mainBlock);

    await sql`
      update blocks
      set status = 'complete', completed_at = '2026-09-07T13:00:00Z'
      where id = ${previous.mainBlock.id}
    `;
    await sql`
      insert into sets (
        block_id, exercise_key, set_number, load_mode, load_value,
        load_unit, reps, rir, details_json, completed_at
      ) values
        (${previous.mainBlock.id}, 'bench_press', 1, 'external_weight', 140, 'lb', 6, 1, '{}'::jsonb, '2026-09-07T12:00:00Z'),
        (${previous.mainBlock.id}, 'bench_press', 2, 'external_weight', 145, 'lb', 5, 1, '{}'::jsonb, '2026-09-07T12:05:00Z')
    `;

    const initialTarget = await getTodayWithSql("2026-09-14", sql);
    assert.ok(initialTarget.mainBlock);
    await sql`
      insert into sets (
        block_id, exercise_key, set_number, load_mode, load_value,
        load_unit, reps, rir, details_json, completed_at
      ) values (
        ${initialTarget.mainBlock.id}, 'bench_press', 1, 'external_weight',
        150, 'lb', 5, 1, '{}'::jsonb, '2026-09-14T12:00:00Z'
      )
    `;

    const labels: ProductionQueryLabel[] = [];
    const today = await getTodayWithSql("2026-09-14", sql, (label) => labels.push(label));
    const hydration = labels.filter((label) => hydrationLabels.has(label));

    assert.deepEqual(hydration, ["week-block-state", "current-evidence", "prior-evidence"]);
    assert.equal(today.weekSchedule.days.length, 7);
    assert.equal(today.mainBlock?.actual.sets.length, 1);
    assert.equal(today.mainBlock?.actual.sets[0]?.loadValue, 150);
    assert.equal(today.mainBlock?.previousPerformance?.sets.length, 2);

    const bench = today.mainBlock?.prescription.activities.find(
      (activity) => activity.key === "bench_press",
    );
    assert.equal(bench?.baseline?.basis, "logged_actual");
    assert.equal(bench?.baseline?.suggested.loadValue, 145);
  });
});
