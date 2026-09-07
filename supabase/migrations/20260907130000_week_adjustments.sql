create table if not exists public.week_adjustments (
  program_id text not null references public.programs(id),
  week_start date not null,
  mapping_json jsonb not null default '{}'::jsonb,
  previous_mapping_json jsonb,
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz not null,
  primary key (program_id, week_start)
);
