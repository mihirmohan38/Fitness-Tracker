/** Publishes the canonical program through an explicit, atomic production command. */
import postgres, { type Sql } from "postgres";

import { blockOnePlan } from "@/data/block-1";

type ProgramRow = {
  id: string;
  name: string;
  version: string;
  starts_on: string;
  plan_matches: boolean;
};

export async function publishProductionProgram(sql: Sql): Promise<void> {
  const planJson = JSON.stringify(blockOnePlan);
  await sql.begin(async (transaction) => {
    const [existing] = await transaction<ProgramRow[]>`
      select id, name, version, starts_on::text, plan_json = ${planJson}::jsonb as plan_matches
      from programs
      where id = ${blockOnePlan.id}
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
        insert into programs (id, name, version, starts_on, plan_json, active)
        values (
          ${blockOnePlan.id}, ${blockOnePlan.name}, ${blockOnePlan.version},
          ${blockOnePlan.startsOn}::date, ${planJson}::jsonb, false
        )
      `;
    }

    await transaction`update programs set active = (id = ${blockOnePlan.id})`;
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
