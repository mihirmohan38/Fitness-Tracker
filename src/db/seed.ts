import { blockOnePlan } from "@/data/block-1";
import { eq, ne } from "drizzle-orm";

import { getDatabase, type TrainingDatabase } from "./client";
import { programs } from "./schema";

export function seed(db: TrainingDatabase = getDatabase()): void {
  const planJson = JSON.stringify(blockOnePlan);
  db.$client.transaction(() => {
    const existing = db.select().from(programs).where(eq(programs.id, blockOnePlan.id)).get();
    if (existing && (
      existing.name !== blockOnePlan.name
      || existing.version !== blockOnePlan.version
      || existing.startsOn !== blockOnePlan.startsOn
      || existing.planJson !== planJson
    )) {
      throw new Error(`Published program ${blockOnePlan.id} is immutable; publish a new program id.`);
    }

    if (!existing) {
      db.insert(programs).values({
        id: blockOnePlan.id,
        name: blockOnePlan.name,
        version: blockOnePlan.version,
        startsOn: blockOnePlan.startsOn,
        planJson,
        active: false,
      }).run();
    }

    db.update(programs).set({ active: false }).where(ne(programs.id, blockOnePlan.id)).run();
    db.update(programs).set({ active: true }).where(eq(programs.id, blockOnePlan.id)).run();
  }).immediate();
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed();
  console.log(`Seeded ${blockOnePlan.name} (${blockOnePlan.version}).`);
}
