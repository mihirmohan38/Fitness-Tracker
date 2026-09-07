import { blockOnePlan } from "@/data/block-1";

import { getDatabase, type TrainingDatabase } from "./client";
import { programs } from "./schema";

export function seed(db: TrainingDatabase = getDatabase()): void {
  db.insert(programs)
    .values({
      id: blockOnePlan.id,
      name: blockOnePlan.name,
      version: blockOnePlan.version,
      startsOn: blockOnePlan.startsOn,
      planJson: JSON.stringify(blockOnePlan),
      active: true,
    })
    .onConflictDoUpdate({
      target: programs.id,
      set: {
        name: blockOnePlan.name,
        version: blockOnePlan.version,
        startsOn: blockOnePlan.startsOn,
        planJson: JSON.stringify(blockOnePlan),
        active: true,
      },
    })
    .run();
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed();
  console.log(`Seeded ${blockOnePlan.name} (${blockOnePlan.version}).`);
}
