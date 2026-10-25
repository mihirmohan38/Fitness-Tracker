alter table public.days
  add column if not exists workout_prescription_json jsonb,
  add column if not exists workout_prescription_revision integer not null default 0;

alter table public.days
  drop constraint if exists days_workout_prescription_revision_nonnegative;

alter table public.days
  add constraint days_workout_prescription_revision_nonnegative
  check (workout_prescription_revision >= 0);
