-- Multi-user ownership. See docs/MULTI-USER-TDD.md.
--
-- Adds profiles, gives every training row an owner, and widens every key with
-- user_id so two profiles can hold the same dates and ids. Existing rows move to
-- a fixed "first owner" profile whose email is set afterwards with
-- `pnpm profile:claim-owner`. No row id changes and nothing is deleted.
--
-- profiles.auth_user_id deliberately has no foreign key to auth.users so this
-- file keeps applying on stock PostgreSQL in CI.
begin;

create table public.profiles (
  id uuid primary key,
  email text not null unique check (email = lower(email)),
  display_name text,
  auth_user_id uuid unique,
  created_at timestamptz not null default now()
);

insert into public.profiles (id, email, display_name)
values ('00000000-0000-4000-8000-000000000001', 'owner@placeholder.invalid', 'Owner');

alter table public.programs add column user_id uuid;
alter table public.days add column user_id uuid;
alter table public.blocks add column user_id uuid;
alter table public.sets add column user_id uuid;
alter table public.activities add column user_id uuid;
alter table public.week_adjustments add column user_id uuid;

update public.programs set user_id = '00000000-0000-4000-8000-000000000001';
update public.days set user_id = '00000000-0000-4000-8000-000000000001';
update public.blocks set user_id = '00000000-0000-4000-8000-000000000001';
update public.sets set user_id = '00000000-0000-4000-8000-000000000001';
update public.activities set user_id = '00000000-0000-4000-8000-000000000001';
update public.week_adjustments set user_id = '00000000-0000-4000-8000-000000000001';

alter table public.programs alter column user_id set not null;
alter table public.days alter column user_id set not null;
alter table public.blocks alter column user_id set not null;
alter table public.sets alter column user_id set not null;
alter table public.activities alter column user_id set not null;
alter table public.week_adjustments alter column user_id set not null;

-- Children first: single-column foreign keys depend on the old primary keys.
alter table public.sets drop constraint sets_block_id_fkey;
alter table public.activities drop constraint activities_block_id_fkey;
alter table public.blocks drop constraint blocks_day_id_fkey;
alter table public.days drop constraint days_program_id_fkey;
alter table public.week_adjustments drop constraint week_adjustments_program_id_fkey;

alter table public.programs drop constraint programs_pkey;
alter table public.programs add primary key (user_id, id);
alter table public.programs
  add constraint programs_user_id_fkey foreign key (user_id) references public.profiles(id);
create unique index programs_one_active_per_user on public.programs(user_id) where active;

alter table public.days drop constraint days_pkey;
alter table public.days drop constraint days_date_key;
drop index if exists public.days_date_idx;
alter table public.days add primary key (user_id, id);
alter table public.days add constraint days_user_date_key unique (user_id, date);
alter table public.days
  add constraint days_program_fkey foreign key (user_id, program_id) references public.programs(user_id, id);

alter table public.blocks drop constraint blocks_pkey;
alter table public.blocks drop constraint blocks_day_id_block_key_key;
drop index if exists public.blocks_day_idx;
alter table public.blocks add primary key (user_id, id);
alter table public.blocks add constraint blocks_user_day_block_key unique (user_id, day_id, block_key);
alter table public.blocks
  add constraint blocks_day_fkey foreign key (user_id, day_id) references public.days(user_id, id);

alter table public.sets drop constraint sets_block_id_exercise_key_set_number_key;
drop index if exists public.sets_exercise_history_idx;
alter table public.sets
  add constraint sets_user_block_exercise_number_key unique (user_id, block_id, exercise_key, set_number);
alter table public.sets
  add constraint sets_block_fkey foreign key (user_id, block_id) references public.blocks(user_id, id);
create index sets_exercise_history_idx on public.sets(user_id, exercise_key, completed_at);

alter table public.activities drop constraint activities_block_id_activity_key_key;
alter table public.activities
  add constraint activities_user_block_activity_key unique (user_id, block_id, activity_key);
alter table public.activities
  add constraint activities_block_fkey foreign key (user_id, block_id) references public.blocks(user_id, id);

alter table public.week_adjustments drop constraint week_adjustments_pkey;
alter table public.week_adjustments add primary key (user_id, program_id, week_start);
alter table public.week_adjustments
  add constraint week_adjustments_program_fkey foreign key (user_id, program_id) references public.programs(user_id, id);

-- The application connects directly as a privileged role, which bypasses
-- row-level security. Enabling it with no policies closes the Supabase Data API
-- (anon and authenticated roles), which becomes reachable once the publishable
-- key is used in the browser for sign-in.
alter table public.profiles enable row level security;
alter table public.programs enable row level security;
alter table public.days enable row level security;
alter table public.blocks enable row level security;
alter table public.sets enable row level security;
alter table public.activities enable row level security;
alter table public.week_adjustments enable row level security;

commit;
