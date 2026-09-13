import assert from "node:assert/strict";
import test from "node:test";

import { createDatabase } from "@/db/client";
import { seedDemoData } from "@/db/demo-seed";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";

test("local demo data is realistic, persistent, and idempotent", () => {
  const db = createDatabase(":memory:");
  try {
    migrate(db);
    seed(db);
    seedDemoData(db);
    seedDemoData(db);

    assert.equal((db.$client.prepare("SELECT count(*) AS count FROM days WHERE id LIKE 'demo-%'").get() as { count: number }).count, 6);
    assert.equal((db.$client.prepare("SELECT count(*) AS count FROM sets WHERE block_id LIKE 'demo-%'").get() as { count: number }).count, 17);
    assert.deepEqual(
      db.$client.prepare("SELECT load_value, reps FROM sets WHERE block_id = 'demo-2026-08-24-upper_a' AND exercise_key = 'bench_press' ORDER BY set_number").all(),
      [{ load_value: 135, reps: 6 }, { load_value: 145, reps: 5 }, { load_value: 140, reps: 5 }],
    );
    assert.deepEqual(
      db.$client.prepare("SELECT load_value, reps FROM sets WHERE exercise_key = 'bench_press' ORDER BY load_value DESC LIMIT 1").get(),
      { load_value: 155, reps: 3 },
    );
  } finally {
    db.$client.close();
  }
});
