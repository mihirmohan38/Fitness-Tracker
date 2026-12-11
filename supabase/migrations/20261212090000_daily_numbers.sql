-- Daily numbers: steps and food against personal targets. See docs/DAILY-NUMBERS.md
-- and docs/DAILY-NUMBERS-TDD.md.
--
-- Every table is owned by a profile and keyed by user_id first. Nutrition
-- totals are never stored: they are summed from food_entries when read.
-- Purely additive: no existing table or row is touched.
begin;

create table public.daily_targets (
  user_id uuid primary key references public.profiles(id),
  steps integer check (steps between 0 and 200000),
  calories integer check (calories between 0 and 20000),
  protein_g integer check (protein_g between 0 and 2000),
  carbs_g integer check (carbs_g between 0 and 2000),
  fat_g integer check (fat_g between 0 and 2000),
  updated_at timestamptz not null default now()
);

create table public.daily_steps (
  user_id uuid not null references public.profiles(id),
  date date not null,
  steps integer not null check (steps between 0 and 200000),
  source text not null check (source in ('manual', 'assistant', 'automation')),
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

create table public.food_entries (
  user_id uuid not null references public.profiles(id),
  id bigint generated always as identity,
  date date not null,
  label text not null check (char_length(btrim(label)) between 1 and 200),
  calories integer not null check (calories between 0 and 10000),
  protein_g numeric(5,1) not null check (protein_g between 0 and 1000),
  carbs_g numeric(5,1) not null check (carbs_g between 0 and 1000),
  fat_g numeric(5,1) not null check (fat_g between 0 and 1000),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index food_entries_user_date_idx on public.food_entries (user_id, date);

-- One token per profile for the iPhone steps automation. Only the SHA-256 hash
-- of the token is stored; the token itself is shown once and never kept.
create table public.ingest_tokens (
  user_id uuid primary key references public.profiles(id),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- As for every other table: the application connects as a privileged role,
-- and row-level security with no policies closes the Supabase Data API.
alter table public.daily_targets enable row level security;
alter table public.daily_steps enable row level security;
alter table public.food_entries enable row level security;
alter table public.ingest_tokens enable row level security;

commit;
