import fs from "node:fs";
import path from "node:path";

import type { TrainingDatabase } from "./client";

export function migrate(db: TrainingDatabase): void {
  for (const filename of ["0000_initial.sql", "0001_week_adjustments.sql"]) {
    const migrationPath = path.join(process.cwd(), "drizzle", filename);
    db.$client.exec(fs.readFileSync(migrationPath, "utf8"));
  }
}
