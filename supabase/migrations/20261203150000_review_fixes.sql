-- Fixes from the M2 review: retries, crashed jobs, storage writes, the
-- storage quota, orphaned files and translatable failure reasons.

-------------------------------------------------------------------------------
-- Failure reasons the interface can translate
-------------------------------------------------------------------------------

alter table public.sources
  add column error_code text,
  add column error_params jsonb not null default '{}'::jsonb;

-------------------------------------------------------------------------------
-- Jobs: re-queueing pulls a waiting job forward instead of being ignored
-------------------------------------------------------------------------------

create or replace function private.enqueue_job(
  ws uuid, job public.job_type, job_payload jsonb, key text, at timestamptz default now()
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.jobs (workspace_id, type, payload, dedupe_key, run_at)
  values (ws, job, job_payload, key, at)
  on conflict (dedupe_key) do update
    set status = 'queued',
        -- A job still waiting (for an AI model, say) keeps its attempts but
        -- runs at the earlier of the two times.
        run_at = case when public.jobs.status = 'queued'
                      then least(public.jobs.run_at, excluded.run_at)
                      else excluded.run_at end,
        attempts = case when public.jobs.status = 'queued' then public.jobs.attempts else 0 end,
        locked_at = null, last_error = null, finished_at = null, payload = excluded.payload
    where public.jobs.status in ('queued', 'done', 'failed');
$$;

-- A job whose runner died on its last attempt fails, and so does its source,
-- instead of being claimed again forever.
create or replace function public.claim_jobs(batch int)
returns setof public.jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  with exhausted as (
    update public.jobs j
    set status = 'failed', locked_at = null, finished_at = now(),
        last_error = 'The runner stopped before the last attempt finished'
    where j.status = 'running'
      and j.locked_at < now() - interval '10 minutes'
      and j.attempts >= j.max_attempts
    returning j.workspace_id, j.payload
  )
  update public.sources s
  set status = 'failed', error = 'Processing failed. Try again later.', error_code = 'failed', error_params = '{}'
  from exhausted e
  where s.id::text = e.payload ->> 'source_id' and s.workspace_id = e.workspace_id;

  return query
  update public.jobs j
  set status = 'running', locked_at = now(), attempts = j.attempts + 1
  where j.id in (
    select q.id from public.jobs q
    where (q.status = 'queued' and q.run_at <= now())
       or (q.status = 'running' and q.locked_at < now() - interval '10 minutes' and q.attempts < q.max_attempts)
    order by q.run_at
    limit greatest(1, least(batch, 20))
    for update skip locked
  )
  returning j.*;
end;
$$;

-------------------------------------------------------------------------------
-- Storage writes: no deletes from the browser, only five keyframe slots
-------------------------------------------------------------------------------

-- With no way to delete, an upload token that outlives its source's upload
-- cannot put new bytes where checked ones were. Files are removed by the job
-- runner instead.
drop policy "editors delete their workspace's files" on storage.objects;

create or replace function private.may_upload(bucket text, object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.sources s
    where s.status = 'uploading'
      and s.workspace_id in (
        select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[])
      )
      and (
        (bucket = 'sources' and s.storage_path = object_name)
        or (
          bucket = 'assets'
          and s.mime in ('video/mp4', 'video/quicktime')
          and object_name ~ ('^' || s.workspace_id::text || '/' || s.id::text || '/frame-[0-4]\.webp$')
        )
      )
  );
$$;

-------------------------------------------------------------------------------
-- Storage quota
-------------------------------------------------------------------------------

-- Must match limits.workspaceStorageBytes in lib/config.ts; a test checks.
create function private.storage_limit()
returns bigint
language sql
immutable
set search_path = ''
as $$ select 314572800::bigint $$;

-- Everything a workspace stores: every uploaded file, whatever its status,
-- plus keyframes and page preview images.
create function private.storage_used(ws uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select sum(s.size_bytes) from public.sources s
    where s.workspace_id = ws and s.kind = 'file'
  ), 0) + coalesce((
    select sum(a.size_bytes) from public.assets a
    where a.workspace_id = ws and a.bucket = 'assets'
  ), 0);
$$;

create or replace function public.workspace_storage_bytes(ws uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select private.storage_used(ws) where private.is_member(ws);
$$;

create or replace function public.create_file_source(
  ws uuid, source_role public.source_role, file_name text, file_mime text, file_size bigint
)
returns table (source_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  new_id uuid := gen_random_uuid();
  path text;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  -- Serialises uploads within a workspace so two cannot both squeeze in.
  perform 1 from public.workspaces w where w.id = ws for update;
  if private.storage_used(ws) + greatest(file_size, 0) > private.storage_limit() then
    raise exception 'quota_exceeded' using errcode = 'P0001';
  end if;

  path := ws::text || '/' || new_id::text || '/' || private.storage_name(file_name);
  insert into public.sources (id, workspace_id, kind, role, title, mime, storage_path, size_bytes, status, created_by)
  values (new_id, ws, 'file', source_role, left(btrim(file_name), 300), file_mime, path, file_size, 'uploading', uid);

  return query select new_id, path;
end;
$$;

-- Called by the job runner with the measured size of a source's file plus
-- anything stored alongside it. Records the size if it fits; otherwise
-- returns false and records nothing.
create function public.reserve_storage(source uuid, file_bytes bigint, extra_bytes bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid;
  current_bytes bigint;
  current_assets bigint;
begin
  select s.workspace_id, coalesce(s.size_bytes, 0) into ws, current_bytes
  from public.sources s where s.id = source;
  if ws is null then
    return false;
  end if;
  perform 1 from public.workspaces w where w.id = ws for update;
  select coalesce(sum(a.size_bytes), 0) into current_assets
  from public.assets a where a.source_id = source and a.bucket = 'assets';

  if private.storage_used(ws) - current_bytes - current_assets + file_bytes + extra_bytes
     > private.storage_limit() then
    return false;
  end if;
  update public.sources s set size_bytes = file_bytes where s.id = source;
  return true;
end;
$$;

revoke execute on function private.storage_limit() from public;
revoke execute on function private.storage_used(uuid) from public;
revoke execute on function public.reserve_storage(uuid, bigint, bigint) from public;
grant execute on function private.storage_limit() to service_role;
grant execute on function private.storage_used(uuid) to service_role;
grant execute on function public.reserve_storage(uuid, bigint, bigint) to service_role;

-------------------------------------------------------------------------------
-- Orphaned files, for the job runner to remove
-------------------------------------------------------------------------------

-- Files nothing points to any more: from deleted sources, from rejected
-- uploads whose path was written again, or from abandoned uploads. Only files
-- older than every upload token (two hours) are returned.
create function public.orphaned_files(older_than interval, max_rows int)
returns table (bucket text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.bucket_id in ('sources', 'assets')
    and o.created_at < now() - older_than
    and not exists (
      select 1 from public.sources s
      where o.bucket_id = 'sources'
        and s.storage_path = o.name
        -- A rejected upload's file is removed and its size zeroed; a file
        -- that reappears there was written by a stale token.
        and not (s.status = 'failed' and s.size_bytes = 0)
    )
    and not exists (
      select 1 from public.assets a
      where a.bucket = o.bucket_id and a.storage_path = o.name
    )
    -- Keyframes of a video still being processed are not assets yet.
    and not exists (
      select 1 from public.sources s
      where o.bucket_id = 'assets'
        and s.status in ('uploading', 'pending', 'processing', 'needs_model')
        and o.name like s.workspace_id::text || '/' || s.id::text || '/%'
    )
  order by o.created_at
  limit greatest(1, least(max_rows, 200));
$$;

revoke execute on function public.orphaned_files(interval, int) from public;
grant execute on function public.orphaned_files(interval, int) to service_role;
