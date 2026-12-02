-- Owners can update these columns through the Data API, so the database checks
-- them as well as the settings form.

create function private.is_time_zone(tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = tz);
$$;

revoke execute on function private.is_time_zone(text) from public;
grant execute on function private.is_time_zone(text) to authenticated, service_role;

alter table public.workspaces
  add constraint workspaces_name_not_blank check (name ~ '\S'),
  add constraint workspaces_default_language_check check (default_language in ('en', 'ko')),
  add constraint workspaces_timezone_check check (private.is_time_zone(timezone));
