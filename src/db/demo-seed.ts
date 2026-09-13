import { blockOnePlan } from "@/data/block-1";

import { getDatabase, type TrainingDatabase } from "./client";
import { initializeDatabase } from "./init";

interface DemoSet {
  exerciseKey: string;
  setNumber: number;
  loadMode: "added_weight" | "external_weight";
  loadValue: number;
  loadUnit: "lb";
  reps: number;
  rir: number;
}

interface DemoSession {
  date: string;
  blockKey: "upper_a" | "upper_b" | "lower_a";
  sets: DemoSet[];
}

const demoSessions: DemoSession[] = [
  {
    date: "2026-08-17",
    blockKey: "upper_a",
    sets: [
      { exerciseKey: "weighted_pull_up", setNumber: 1, loadMode: "added_weight", loadValue: 30, loadUnit: "lb", reps: 3, rir: 1 },
      { exerciseKey: "bench_press", setNumber: 1, loadMode: "external_weight", loadValue: 155, loadUnit: "lb", reps: 3, rir: 1 },
    ],
  },
  {
    date: "2026-08-20",
    blockKey: "upper_b",
    sets: [
      { exerciseKey: "incline_dumbbell_press", setNumber: 1, loadMode: "external_weight", loadValue: 55, loadUnit: "lb", reps: 6, rir: 1 },
    ],
  },
  {
    date: "2026-08-23",
    blockKey: "lower_a",
    sets: [
      { exerciseKey: "back_squat", setNumber: 1, loadMode: "external_weight", loadValue: 165, loadUnit: "lb", reps: 3, rir: 1 },
    ],
  },
  {
    date: "2026-08-24",
    blockKey: "upper_a",
    sets: [
      { exerciseKey: "weighted_pull_up", setNumber: 1, loadMode: "added_weight", loadValue: 20, loadUnit: "lb", reps: 5, rir: 2 },
      { exerciseKey: "weighted_pull_up", setNumber: 2, loadMode: "added_weight", loadValue: 25, loadUnit: "lb", reps: 4, rir: 1 },
      { exerciseKey: "weighted_pull_up", setNumber: 3, loadMode: "added_weight", loadValue: 20, loadUnit: "lb", reps: 5, rir: 1 },
      { exerciseKey: "bench_press", setNumber: 1, loadMode: "external_weight", loadValue: 135, loadUnit: "lb", reps: 6, rir: 2 },
      { exerciseKey: "bench_press", setNumber: 2, loadMode: "external_weight", loadValue: 145, loadUnit: "lb", reps: 5, rir: 1 },
      { exerciseKey: "bench_press", setNumber: 3, loadMode: "external_weight", loadValue: 140, loadUnit: "lb", reps: 5, rir: 1 },
    ],
  },
  {
    date: "2026-08-27",
    blockKey: "upper_b",
    sets: [
      { exerciseKey: "incline_dumbbell_press", setNumber: 1, loadMode: "external_weight", loadValue: 45, loadUnit: "lb", reps: 10, rir: 2 },
      { exerciseKey: "incline_dumbbell_press", setNumber: 2, loadMode: "external_weight", loadValue: 50, loadUnit: "lb", reps: 8, rir: 1 },
      { exerciseKey: "incline_dumbbell_press", setNumber: 3, loadMode: "external_weight", loadValue: 45, loadUnit: "lb", reps: 10, rir: 1 },
    ],
  },
  {
    date: "2026-08-30",
    blockKey: "lower_a",
    sets: [
      { exerciseKey: "back_squat", setNumber: 1, loadMode: "external_weight", loadValue: 135, loadUnit: "lb", reps: 6, rir: 2 },
      { exerciseKey: "back_squat", setNumber: 2, loadMode: "external_weight", loadValue: 145, loadUnit: "lb", reps: 5, rir: 2 },
      { exerciseKey: "back_squat", setNumber: 3, loadMode: "external_weight", loadValue: 145, loadUnit: "lb", reps: 4, rir: 1 },
      { exerciseKey: "back_squat", setNumber: 4, loadMode: "external_weight", loadValue: 140, loadUnit: "lb", reps: 5, rir: 1 },
    ],
  },
];

export function seedDemoData(db: TrainingDatabase = getDatabase()): void {
  const insertDay = db.$client.prepare("INSERT OR IGNORE INTO days (id, date, program_id, note) VALUES (?, ?, ?, ?)");
  const insertBlock = db.$client.prepare(`
    INSERT OR IGNORE INTO blocks
      (id, day_id, block_key, status, started_at, completed_at, note, prescription_revision)
    VALUES (?, ?, ?, 'complete', ?, ?, ?, 0)
  `);
  const insertActivity = db.$client.prepare(`
    INSERT OR IGNORE INTO activities
      (block_id, activity_key, status, duration_seconds, details_json, completed_at)
    VALUES (?, 'warmup', 'complete', 420, ?, ?)
  `);
  const insertSet = db.$client.prepare(`
    INSERT OR IGNORE INTO sets
      (block_id, exercise_key, set_number, load_mode, load_value, load_unit, reps, rir, rest_seconds, details_json, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 120, ?, ?)
  `);

  db.$client.transaction(() => {
    for (const session of demoSessions) {
      const dayId = `demo-${session.date}`;
      const blockId = `${dayId}-${session.blockKey}`;
      const startedAt = `${session.date}T17:00:00.000Z`;
      const completedAt = `${session.date}T18:00:00.000Z`;
      const details = JSON.stringify({ demo: true });
      insertDay.run(dayId, session.date, blockOnePlan.id, "Local demo workout");
      insertBlock.run(blockId, dayId, session.blockKey, startedAt, completedAt, "Local demo workout");
      insertActivity.run(blockId, details, `${session.date}T17:07:00.000Z`);
      session.sets.forEach((set, index) => {
        insertSet.run(
          blockId,
          set.exerciseKey,
          set.setNumber,
          set.loadMode,
          set.loadValue,
          set.loadUnit,
          set.reps,
          set.rir,
          details,
          `${session.date}T17:${String(10 + index * 3).padStart(2, "0")}:00.000Z`,
        );
      });
    }
  }).immediate();
}

if (process.argv[1]?.endsWith("demo-seed.ts")) {
  if (process.env.DATABASE_URL) throw new Error("Refusing to seed local demo data while DATABASE_URL is configured.");
  initializeDatabase();
  seedDemoData();
  console.log(`Initialized the local database with ${demoSessions.length} persistent demo workouts.`);
}
