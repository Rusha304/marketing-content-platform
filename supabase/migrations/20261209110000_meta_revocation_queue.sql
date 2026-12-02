-- Meta's callbacks arrive without a signed-in person, and only the job runner
-- holds the service role. So a callback, once its signature checks out,
-- leaves the signed request here through this one narrow function; the job
-- runner verifies it again, disconnects the accounts and marks it done
-- within a minute.
create table public.meta_revocations (
  id bigint generated always as identity primary key,
  signed_request text not null check (char_length(signed_request) between 10 and 4096),
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.meta_revocations enable row level security;
grant select, update, delete on public.meta_revocations to service_role;

create function public.receive_meta_revocation(signed text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if signed is null or char_length(signed) not between 10 and 4096 then
    return;
  end if;
  -- A flood of requests cannot fill the database: past this many waiting, more are dropped.
  if (select count(*) from public.meta_revocations m where m.processed_at is null) >= 1000 then
    return;
  end if;
  insert into public.meta_revocations (signed_request) values (signed);
end;
$$;

revoke execute on function public.receive_meta_revocation(text) from public;
grant execute on function public.receive_meta_revocation(text) to anon, authenticated, service_role;

-- Done requests are kept a week, for the record.
select cron.schedule('meta-revocations-cleanup', '23 3 * * *',
  $$ delete from public.meta_revocations where processed_at < now() - interval '7 days' $$);
