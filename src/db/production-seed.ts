/** Publishes the canonical program through an explicit, atomic production command. */
import postgres, { type Sql } from "postgres";

import { blockOnePlan } from "@/data/block-1";
import { FIRST_PROFILE_ID } from "@/lib/server/runtime-mode";

type ProgramRow = {
  id: string;
  name: string;
  version: string;
  starts_on: string;
  plan_matches: boolean;
};

/**
 * Publishes the canonical program into one profile. Every statement is scoped
 * to that profile; other profiles' programs and days are untouched.
 */
export async function publishProductionProgram(sql: Sql, userId: string = FIRST_PROFILE_ID): Promise<void> {
  const planJson = JSON.stringify(blockOnePlan);
  await sql.begin(async (transaction) => {
    const [existing] = await transaction<ProgramRow[]>`
      select id, name, version, starts_on::text, plan_json = ${planJson}::jsonb as plan_matches
      from programs
      where user_id = ${userId}::uuid and id = ${blockOnePlan.id}
      for update
    `;
    if (existing && (
      existing.name !== blockOnePlan.name
      || existing.version !== blockOnePlan.version
      || existing.starts_on !== blockOnePlan.startsOn
      || !existing.plan_matches
    )) {
      throw new Error(`Published program ${blockOnePlan.id} is immutable; publish a new program id.`);
    }

    if (!existing) {
      await transaction`
        insert into programs (user_id, id, name, version, starts_on, plan_json, active)
        values (
          ${userId}::uuid, ${blockOnePlan.id}, ${blockOnePlan.name}, ${blockOnePlan.version},
          ${blockOnePlan.startsOn}::date, ${planJson}::jsonb, false
        )
      `;
    }

    for (const date of Object.keys(blockOnePlan.pinnedLowerVariants ?? {})) {
      const [day] = await transaction<{ id: string; program_id: string; non_pristine: boolean }[]>`
        select d.id, d.program_id,
          (d.note is not null
            or d.workout_prescription_json is not null
            or d.workout_prescription_revision <> 0
            or exists (
              select 1 from blocks b
              where b.user_id = d.user_id and b.day_id = d.id and (
                b.status <> 'not_started'
                or b.replacement is not null
                or b.started_at is not null
                or b.completed_at is not null
                or b.note is not null
                or b.session_prescription_json is not null
                or b.prescription_revision <> 0
                or exists (select 1 from sets s where s.user_id = b.user_id and s.block_id = b.id)
                or exists (select 1 from activities a where a.user_id = b.user_id and a.block_id = b.id)
              )
            )) as non_pristine
        from days d
        where d.user_id = ${userId}::uuid and d.date = ${date}::date
        for update
      `;
      if (!day || day.program_id === blockOnePlan.id) continue;
      if (day.non_pristine) throw new Error(`Pinned lower session ${date} already has training evidence and cannot be rebound.`);
      await transaction`delete from blocks where user_id = ${userId}::uuid and day_id = ${day.id}`;
      await transaction`update days set program_id = ${blockOnePlan.id} where user_id = ${userId}::uuid and id = ${day.id}`;
    }

    await transaction`update programs set active = false where user_id = ${userId}::uuid and active and id <> ${blockOnePlan.id}`;
    await transaction`update programs set active = true where user_id = ${userId}::uuid and id = ${blockOnePlan.id} and not active`;
  });
}

export async function publishProductionProgramFromEnvironment(): Promise<void> {
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to publish the production program.");
  const sql = postgres(connectionString, { max: 1, prepare: false });
  try {
    await publishProductionProgram(sql);
  } finally {
    await sql.end();
  }
}

if (process.argv[1]?.endsWith("production-seed.ts")) {
  publishProductionProgramFromEnvironment()
    .then(() => console.log(`Published ${blockOnePlan.name} (${blockOnePlan.version}).`))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
