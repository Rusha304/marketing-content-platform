-- pg_timezone_names includes entries that browsers and Node cannot use, such
-- as posix/... and Factory. Only accept zones that work everywhere the
-- workspace's time zone is displayed.
create or replace function private.is_time_zone(tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from pg_catalog.pg_timezone_names
    where name = tz
      and name not like 'posix/%'
      and name not in ('Factory', 'localtime', 'posixrules')
  );
$$;
