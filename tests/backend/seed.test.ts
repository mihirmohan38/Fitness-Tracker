import assert from "node:assert/strict";
import test from "node:test";

import { createDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import { programs } from "@/db/schema";
import { blockOnePlan } from "@/data/block-1";
import { eq } from "drizzle-orm";

test("program publication is idempotent and leaves one immutable active version", () => {
  const db = createDatabase(":memory:");
  try {
    migrate(db);
    db.insert(programs).values({
      id: "older-program",
      name: "Older program",
      version: "v1",
      startsOn: blockOnePlan.startsOn,
      planJson: "{}",
      active: true,
    }).run();

    seed(db);
    seed(db);

    const rows = db.select().from(programs).all();
    assert.equal(rows.filter((row) => row.active).length, 1);
    assert.equal(rows.find((row) => row.active)?.id, blockOnePlan.id);

    db.update(programs).set({ name: "Mutated" }).where(eq(programs.id, blockOnePlan.id)).run();
    assert.throws(() => seed(db), /immutable/);
    assert.equal(db.select().from(programs).where(eq(programs.id, blockOnePlan.id)).get()?.name, "Mutated");
  } finally {
    db.$client.close();
  }
});
