import { databasePath, getDatabase } from "./client";
import { migrate } from "./migrate";
import { seed } from "./seed";

export function initializeDatabase(): void {
  const db = getDatabase();
  migrate(db);
  seed(db);
}

if (process.argv[1]?.endsWith("init.ts")) {
  initializeDatabase();
  console.log(`Initialized Training Log at ${databasePath()}.`);
}
