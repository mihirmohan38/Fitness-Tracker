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

    for (const date of Object.keys(blockOnePlan.pinnedLowerVariants ?? {})) {
      const day = db.$client.prepare(`
        select d.id, d.program_id as programId,
          (d.note is not null
            or d.workout_prescription_json is not null
            or d.workout_prescription_revision <> 0
            or exists (
              select 1 from blocks b
              where b.day_id = d.id and (
                b.status <> 'not_started'
                or b.replacement is not null
                or b.started_at is not null
                or b.completed_at is not null
                or b.note is not null
                or b.session_prescription_json is not null
                or b.prescription_revision <> 0
                or exists (select 1 from sets s where s.block_id = b.id)
                or exists (select 1 from activities a where a.block_id = b.id)
              )
            )) as nonPristine
        from days d
        where d.date = ?
      `).get(date) as { id: string; programId: string; nonPristine: number } | undefined;
      if (!day || day.programId === blockOnePlan.id) continue;
      if (day.nonPristine) throw new Error(`Pinned lower session ${date} already has training evidence and cannot be rebound.`);
      db.$client.prepare("delete from blocks where day_id = ?").run(day.id);
      db.$client.prepare("update days set program_id = ? where id = ?").run(blockOnePlan.id, day.id);
    }

    db.update(programs).set({ active: false }).where(ne(programs.id, blockOnePlan.id)).run();
    db.update(programs).set({ active: true }).where(eq(programs.id, blockOnePlan.id)).run();
  }).immediate();
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed();
  console.log(`Seeded ${blockOnePlan.name} (${blockOnePlan.version}).`);
}
