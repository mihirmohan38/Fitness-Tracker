alter table public.blocks
  add column if not exists session_prescription_json jsonb,
  add column if not exists prescription_revision integer not null default 0;

alter table public.blocks
  drop constraint if exists blocks_prescription_revision_nonnegative;

alter table public.blocks
  add constraint blocks_prescription_revision_nonnegative
  check (prescription_revision >= 0);
