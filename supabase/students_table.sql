-- Create students table for persistent storage on Vercel / serverless deployments.
-- Run this once in Supabase Dashboard -> SQL Editor.

create table if not exists public.students (
  id text primary key,
  roll_no integer not null default 0,
  year text not null check (year in ('Year 1', 'Year 2', 'Year 3', 'Year 4')),
  name_en text not null,
  name_ar text not null default '',
  gender text not null default 'ذكر',
  national_id_hash text not null default '',
  last5 text not null,
  last4 text not null,
  birth_date text not null default '',
  login_code text not null,
  status text not null default 'enrolled',
  has_duplicate_code boolean not null default false,
  duplicate_count integer not null default 1,
  collision_ids jsonb not null default '[]'::jsonb,
  subjects jsonb not null default '[]'::jsonb,
  overall jsonb not null default '{}'::jsonb,
  terms jsonb not null default '{}'::jsonb,
  is_published boolean not null default true,
  updated_at timestamptz not null default now()
);

create index if not exists idx_students_last5 on public.students (last5);
create index if not exists idx_students_year_roll on public.students (year, roll_no);

-- Security: only the server-side service_role / secret key should access student records.
alter table public.students enable row level security;
revoke all on table public.students from anon, authenticated;
grant all on table public.students to service_role;
