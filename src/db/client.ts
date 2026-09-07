import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";

import * as schema from "./schema";

export type TrainingDatabase = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

let singleton: TrainingDatabase | undefined;

export function databasePath(): string {
  return process.env.TRAINING_LOG_DB_PATH ?? path.join(process.cwd(), "data", "training-log.db");
}

export function createDatabase(filename = databasePath()): TrainingDatabase {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const sqlite = new Database(filename);
  sqlite.pragma("foreign_keys = ON");
  return drizzle(sqlite, { schema }) as TrainingDatabase;
}

export function getDatabase(): TrainingDatabase {
  singleton ??= createDatabase();
  return singleton;
}

export function closeDatabase(db: TrainingDatabase): void {
  db.$client.close();
  if (db === singleton) singleton = undefined;
}
