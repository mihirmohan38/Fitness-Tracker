import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { createDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";

test("SQLite migrations are ordered, tracked, and safe to run again", () => {
  const db = createDatabase(":memory:");
  try {
    migrate(db);
    migrate(db);

    const columns = db.$client.prepare("pragma table_info(blocks)").all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
    const byName = new Map(columns.map((column) => [column.name, column]));
    assert.ok(byName.has("session_prescription_json"));
    assert.equal(byName.get("prescription_revision")?.notnull, 1);
    assert.equal(byName.get("prescription_revision")?.dflt_value, "0");
    const dayColumns = db.$client.prepare("pragma table_info(days)").all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
    const daysByName = new Map(dayColumns.map((column) => [column.name, column]));
    assert.ok(daysByName.has("workout_prescription_json"));
    assert.equal(daysByName.get("workout_prescription_revision")?.notnull, 1);
    assert.equal(daysByName.get("workout_prescription_revision")?.dflt_value, "0");

    const migrations = db.$client.prepare("select filename from training_log_migrations order by filename").all() as Array<{ filename: string }>;
    assert.deepEqual(migrations.map((row) => row.filename), [
      "0000_initial.sql",
      "0001_week_adjustments.sql",
      "0002_session_prescription.sql",
      "0003_day_workout_prescription.sql",
      "0004_daily_numbers.sql",
    ]);
  } finally {
    db.$client.close();
  }
});

test("SQLite upgrades a populated pre-snapshot database without losing workout evidence", () => {
  const db = createDatabase(":memory:");
  try {
    for (const filename of ["0000_initial.sql", "0001_week_adjustments.sql"]) {
      db.$client.exec(fs.readFileSync(path.join(process.cwd(), "drizzle", filename), "utf8"));
    }
    db.$client.prepare("insert into programs (id,name,version,starts_on,plan_json,active) values (?,?,?,?,?,1)").run("legacy", "Legacy", "v1", "2026-09-06", "{}");
    db.$client.prepare("insert into days (id,date,program_id) values (?,?,?)").run("legacy-day", "2026-09-07", "legacy");
    db.$client.prepare("insert into blocks (id,day_id,block_key,status) values (?,?,?,?)").run("legacy-block", "legacy-day", "upper_a", "complete");
    db.$client.prepare("insert into sets (block_id,exercise_key,set_number,load_mode,load_value,load_unit,reps,details_json,completed_at) values (?,?,?,?,?,?,?,?,?)").run("legacy-block", "bench_press", 1, "external_weight", 135, "lb", 6, "{}", "2026-09-07T12:00:00Z");

    migrate(db);
    migrate(db);

    const block = db.$client.prepare("select session_prescription_json,prescription_revision from blocks where id=?").get("legacy-block") as { session_prescription_json: string | null; prescription_revision: number };
    const set = db.$client.prepare("select load_value,reps from sets where block_id=?").get("legacy-block") as { load_value: number; reps: number };
    assert.deepEqual(block, { session_prescription_json: null, prescription_revision: 0 });
    const day = db.$client.prepare("select workout_prescription_json,workout_prescription_revision from days where id=?").get("legacy-day");
    assert.deepEqual(day, { workout_prescription_json: null, workout_prescription_revision: 0 });
    assert.deepEqual(set, { load_value: 135, reps: 6 });
  } finally {
    db.$client.close();
  }
});

test("SQLite adds the daily numbers tables to a populated database without touching training rows", () => {
  const db = createDatabase(":memory:");
  try {
    for (const filename of ["0000_initial.sql", "0001_week_adjustments.sql", "0002_session_prescription.sql", "0003_day_workout_prescription.sql"]) {
      db.$client.exec(fs.readFileSync(path.join(process.cwd(), "drizzle", filename), "utf8"));
    }
    db.$client.prepare("insert into programs (id,name,version,starts_on,plan_json,active) values (?,?,?,?,?,1)").run("legacy", "Legacy", "v1", "2026-09-06", "{}");
    db.$client.prepare("insert into days (id,date,program_id) values (?,?,?)").run("legacy-day", "2026-09-07", "legacy");
    db.$client.prepare("insert into blocks (id,day_id,block_key,status) values (?,?,?,?)").run("legacy-block", "legacy-day", "upper_a", "complete");
    db.$client.prepare("insert into sets (block_id,exercise_key,set_number,load_mode,load_value,load_unit,reps,details_json,completed_at) values (?,?,?,?,?,?,?,?,?)").run("legacy-block", "bench_press", 1, "external_weight", 135, "lb", 6, "{}", "2026-09-07T12:00:00Z");
    // Record the earlier files as applied, as on an installation from before this migration.
    db.$client.exec("create table training_log_migrations (filename text primary key not null, applied_at text not null)");
    for (const filename of ["0000_initial.sql", "0001_week_adjustments.sql", "0002_session_prescription.sql", "0003_day_workout_prescription.sql"]) {
      db.$client.prepare("insert into training_log_migrations (filename, applied_at) values (?, ?)").run(filename, "2026-12-01T00:00:00Z");
    }

    migrate(db);
    migrate(db);

    const tables = (db.$client.prepare("select name from sqlite_master where type='table' and name in ('daily_targets','daily_steps','food_entries','ingest_tokens') order by name").all() as Array<{ name: string }>).map((row) => row.name);
    assert.deepEqual(tables, ["daily_steps", "daily_targets", "food_entries", "ingest_tokens"]);
    assert.deepEqual(db.$client.prepare("select load_value,reps from sets where block_id=?").get("legacy-block"), { load_value: 135, reps: 6 });
    assert.equal((db.$client.prepare("select count(*) as count from days").get() as { count: number }).count, 1);

    db.$client.prepare("insert into daily_steps (date,steps,source,updated_at) values (?,?,?,?)").run("2026-12-10", 200000, "automation", "2026-12-10T20:00:00Z");
    assert.throws(() => db.$client.prepare("insert into daily_steps (date,steps,source,updated_at) values (?,?,?,?)").run("2026-12-11", 200001, "manual", "x"), /CHECK constraint/);
    assert.throws(() => db.$client.prepare("insert into daily_steps (date,steps,source,updated_at) values (?,?,?,?)").run("2026-12-11", 1, "watch", "x"), /CHECK constraint/);
    assert.throws(() => db.$client.prepare("insert into daily_targets (id,steps,updated_at) values (2,1,'x')").run(), /CHECK constraint/);
    assert.throws(() => db.$client.prepare("insert into food_entries (date,label,calories,protein_g,carbs_g,fat_g,created_at) values ('2026-12-10','',1,1,1,1,'x')").run(), /CHECK constraint/);
    assert.throws(() => db.$client.prepare("insert into ingest_tokens (id,token_hash,created_at) values (1,'plain','x')").run(), /CHECK constraint/);
  } finally {
    db.$client.close();
  }
});
