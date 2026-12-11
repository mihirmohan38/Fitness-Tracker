import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const apiRoot = path.join(process.cwd(), "src", "app", "api");

/**
 * This is the registration gate for hosted read contracts. When a GET route is
 * added or removed, update this list and its PostgreSQL contract together.
 */
const registeredGetRoutes = {
  "src/app/api/blocks/[id]/route.ts": "enforced",
  "src/app/api/daily/route.ts": "enforced",
  "src/app/api/export/route.ts": "enforced",
  "src/app/api/history/route.ts": "enforced",
  "src/app/api/program/route.ts": "enforced",
  "src/app/api/reports/weekly/route.ts": "enforced",
  "src/app/api/today/route.ts": "enforced",
  "src/app/api/week-adjustments/route.ts": "enforced",
} as const satisfies Record<string, "enforced" | "open-known-debt">;

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(absolute);
    return entry.isFile() && entry.name === "route.ts" ? [absolute] : [];
  });
}

function relativePath(absolute: string): string {
  return path.relative(process.cwd(), absolute).split(path.sep).join("/");
}

test("every API GET route is registered for a PostgreSQL read contract", () => {
  const discoveredGetRoutes = routeFiles(apiRoot)
    .filter((filename) => {
      const source = readFileSync(filename, "utf8");
      return /export\s+(?:async\s+)?function\s+GET\b|export\s+const\s+GET\b/.test(source);
    })
    .map(relativePath)
    .sort();

  assert.deepEqual(
    discoveredGetRoutes,
    Object.keys(registeredGetRoutes).sort(),
    "A GET route changed without updating the PostgreSQL query-budget and no-write contracts.",
  );
});
