import fs from "node:fs";
import path from "node:path";

import type { TrainingDatabase } from "./client";

export function migrate(db: TrainingDatabase): void {
  const migrationPath = path.join(process.cwd(), "drizzle", "0000_initial.sql");
  db.$client.exec(fs.readFileSync(migrationPath, "utf8"));
}
