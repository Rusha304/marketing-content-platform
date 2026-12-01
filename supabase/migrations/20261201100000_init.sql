create extension if not exists vector with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Nothing created after this point is reachable through the Data API until a
-- migration grants it. Postgres lets every role execute new functions, and some
-- hosted projects grant new tables to browser roles, so both defaults go.
-- Functions called from policies or by the job runner need an explicit grant.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;
alter default privileges for role postgres
  revoke execute on functions from public;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  timezone text not null default 'UTC',
  default_language text not null default 'en',
  created_at timestamptz not null default now()
);

-- No policies yet: membership arrives with the next migration, so until then
-- only the service role can reach this table.
alter table public.workspaces enable row level security;

revoke all on table public.workspaces from anon, authenticated, service_role;
grant select, insert, update, delete on table public.workspaces to service_role;

-- Reports whether the schema is in place without exposing any row.
create function public.schema_ready()
returns boolean
language sql
stable
set search_path = ''
as $$
  select to_regclass('public.workspaces') is not null;
$$;

revoke execute on function public.schema_ready() from public;
grant execute on function public.schema_ready() to anon, authenticated, service_role;
