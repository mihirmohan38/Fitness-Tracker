import fs from "node:fs";
import path from "node:path";

import type { TrainingDatabase } from "./client";

export function migrate(db: TrainingDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS training_log_migrations (
      filename TEXT PRIMARY KEY NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const filenames = fs.readdirSync(path.join(process.cwd(), "drizzle"))
    .filter((filename) => /^\d+_.+\.sql$/.test(filename))
    .sort();
  const applied = db.$client.prepare("SELECT 1 FROM training_log_migrations WHERE filename = ?");
  const record = db.$client.prepare("INSERT INTO training_log_migrations (filename, applied_at) VALUES (?, ?)");

  for (const filename of filenames) {
    if (applied.get(filename)) continue;
    const migrationPath = path.join(process.cwd(), "drizzle", filename);
    db.$client.transaction(() => {
      db.$client.exec(fs.readFileSync(migrationPath, "utf8"));
      record.run(filename, new Date().toISOString());
    })();
  }
}
