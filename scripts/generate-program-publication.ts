import { writeFileSync } from "node:fs";
import path from "node:path";

import { blockOnePlan } from "@/data/block-1";
import { FIRST_PROFILE_ID } from "@/lib/server/runtime-mode";

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

const output = process.argv[2];
if (!output) throw new Error("Provide the output migration path.");

const planJson = JSON.stringify(blockOnePlan);
if (planJson.includes("$plan$")) throw new Error("Program JSON contains the SQL dollar-quote delimiter.");

const migration = `-- Generated from src/data/block-1.ts by scripts/generate-program-publication.ts.
-- Do not hand-edit the embedded plan JSON; regenerate this file instead.
-- Publishes into the first-owner profile only; other profiles are untouched.
begin;

do $migration$
declare
  target_user constant uuid := ${sqlLiteral(FIRST_PROFILE_ID)}::uuid;
  target_id constant text := ${sqlLiteral(blockOnePlan.id)};
  target_name constant text := ${sqlLiteral(blockOnePlan.name)};
  target_version constant text := ${sqlLiteral(blockOnePlan.version)};
  target_starts_on constant date := ${sqlLiteral(blockOnePlan.startsOn)}::date;
  target_plan constant jsonb := $plan$${planJson}$plan$::jsonb;
  pinned_date date;
  pinned_variant text;
  stored_day record;
begin
  insert into public.programs (user_id, id, name, version, starts_on, plan_json, active)
  values (target_user, target_id, target_name, target_version, target_starts_on, target_plan, false)
  on conflict (user_id, id) do nothing;

  if not exists (
    select 1 from public.programs
    where user_id = target_user
      and id = target_id
      and name = target_name
      and version = target_version
      and starts_on = target_starts_on
      and plan_json = target_plan
  ) then
    raise exception 'Published program % is immutable; the stored row differs from the approved plan.', target_id;
  end if;

  for pinned_date, pinned_variant in
    select key::date, value
    from jsonb_each_text(coalesce(target_plan->'pinnedLowerVariants', '{}'::jsonb))
  loop
    if extract(dow from pinned_date) <> 0 or pinned_variant not in ('lower_a', 'lower_b') then
      raise exception 'Invalid pinned lower session in program %.', target_id;
    end if;

    insert into public.week_adjustments (
      user_id, program_id, week_start, mapping_json, previous_mapping_json, revision, updated_at
    ) values (
      target_user,
      target_id,
      pinned_date,
      jsonb_build_object(
        pinned_date::text,
        jsonb_build_object('originDate', pinned_date::text, 'lowerVariant', pinned_variant)
      ),
      null,
      0,
      now()
    )
    on conflict (user_id, program_id, week_start) do nothing;

    select d.id, d.program_id,
      (d.note is not null
        or d.workout_prescription_json is not null
        or d.workout_prescription_revision <> 0
        or exists (
          select 1 from public.blocks b
          where b.user_id = d.user_id and b.day_id = d.id and (
            b.status <> 'not_started'
            or b.replacement is not null
            or b.started_at is not null
            or b.completed_at is not null
            or b.note is not null
            or b.session_prescription_json is not null
            or b.prescription_revision <> 0
            or exists (select 1 from public.sets s where s.user_id = b.user_id and s.block_id = b.id)
            or exists (select 1 from public.activities a where a.user_id = b.user_id and a.block_id = b.id)
          )
        )) as non_pristine
    into stored_day
    from public.days d
    where d.user_id = target_user and d.date = pinned_date
    for update;

    if found and stored_day.program_id <> target_id then
      if stored_day.non_pristine then
        raise exception 'Pinned lower session % already has training evidence and cannot be rebound.', pinned_date;
      end if;
      delete from public.blocks where user_id = target_user and day_id = stored_day.id;
      update public.days set program_id = target_id where user_id = target_user and id = stored_day.id;
    end if;
  end loop;

  update public.programs set active = false where user_id = target_user and active and id <> target_id;
  update public.programs set active = true where user_id = target_user and id = target_id and not active;
  if (select count(*) from public.programs where user_id = target_user and active) <> 1 then
    raise exception 'Program publication did not leave exactly one active program.';
  end if;
end
$migration$;

commit;
`;

writeFileSync(path.resolve(output), migration);
