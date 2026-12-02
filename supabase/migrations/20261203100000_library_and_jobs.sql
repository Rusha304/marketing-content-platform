-- Library (sources, chunks, facts, assets, style), background jobs and AI call
-- log. Browser roles can read their workspace's rows and make a few checked
-- edits; everything else goes through functions or the job runner, which uses
-- the secret key.

-------------------------------------------------------------------------------
-- Types
-------------------------------------------------------------------------------

create type public.source_kind as enum ('file', 'url');
create type public.source_role as enum ('fact_source', 'style_reference', 'asset_only');
create type public.source_status as enum (
  'uploading', 'pending', 'processing', 'ready', 'failed', 'needs_model'
);
create type public.fact_attribute as enum (
  'price', 'discount', 'promo_start_date', 'promo_end_date',
  'feature', 'terms', 'contact', 'location', 'hours', 'other'
);
create type public.fact_status as enum ('extracted', 'confirmed', 'rejected');
create type public.asset_kind as enum ('image', 'video', 'logo');
create type public.job_type as enum ('ingest_extract', 'ingest_embed', 'ingest_facts', 'ingest_style');
create type public.job_status as enum ('queued', 'running', 'done', 'failed');

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind public.source_kind not null,
  role public.source_role not null,
  title text not null default '' check (char_length(title) <= 300),
  mime text,
  storage_path text,
  url text check (url is null or (url ~ '^https?://' and char_length(url) <= 2048)),
  -- Verified by the job runner from the stored bytes, never taken from the browser.
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  status public.source_status not null default 'uploading',
  error text,
  summary text,
  page_count int check (page_count is null or page_count >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (kind = 'file' and storage_path is not null and url is null)
    or (kind = 'url' and url is not null and storage_path is null)
  )
);

create index sources_workspace_idx on public.sources (workspace_id, created_at desc);
create unique index sources_one_per_hash_idx on public.sources (workspace_id, sha256)
  where sha256 is not null and status <> 'failed';
create unique index sources_one_per_url_idx on public.sources (workspace_id, url)
  where kind = 'url' and status <> 'failed';

create table public.source_chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source_id uuid not null references public.sources (id) on delete cascade,
  ordinal int not null check (ordinal >= 0),
  -- Page or slide number, from 1. Null when the source has no pages (URLs, DOCX).
  page int check (page is null or page >= 1),
  content text not null,
  token_estimate int not null default 0,
  embedding extensions.vector(768),
  created_at timestamptz not null default now(),
  unique (source_id, ordinal)
);

create index source_chunks_workspace_idx on public.source_chunks (workspace_id);
create index source_chunks_embedding_idx on public.source_chunks
  using hnsw (embedding extensions.vector_cosine_ops);

create table public.facts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source_id uuid not null references public.sources (id) on delete cascade,
  chunk_id uuid references public.source_chunks (id) on delete set null,
  page int check (page is null or page >= 1),
  subject text not null check (char_length(subject) between 1 and 300),
  attribute public.fact_attribute not null,
  value_text text not null check (char_length(value_text) between 1 and 2000),
  value_number numeric,
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  value_date date,
  confidence real not null default 0.5 check (confidence between 0 and 1),
  status public.fact_status not null default 'extracted',
  edited boolean not null default false,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index facts_workspace_source_idx on public.facts (workspace_id, source_id);

create table public.style_profiles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  source_ids uuid[] not null default '{}',
  tone jsonb not null default '{}'::jsonb,
  visual jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source_id uuid references public.sources (id) on delete cascade,
  storage_path text not null,
  kind public.asset_kind not null,
  mime text,
  width int check (width is null or width > 0),
  height int check (height is null or height > 0),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  description text,
  focal_point jsonb,
  created_at timestamptz not null default now(),
  unique (storage_path)
);

create index assets_workspace_idx on public.assets (workspace_id, created_at desc);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  type public.job_type not null,
  payload jsonb not null default '{}'::jsonb,
  status public.job_status not null default 'queued',
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  max_attempts int not null default 5,
  locked_at timestamptz,
  last_error text,
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

create index jobs_due_idx on public.jobs (run_at) where status in ('queued', 'running');

create table public.ai_calls (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  task text not null,
  provider text not null,
  model text not null,
  input_tokens int,
  output_tokens int,
  latency_ms int,
  status text not null check (status in ('ok', 'cached', 'rate_limited', 'error', 'invalid_output')),
  cache_key text,
  -- The validated result, so an identical request can be answered from here.
  output jsonb,
  error text,
  created_at timestamptz not null default now()
);

create index ai_calls_workspace_day_idx on public.ai_calls (workspace_id, created_at desc);
create index ai_calls_cache_idx on public.ai_calls (cache_key, created_at desc) where status = 'ok';

alter table public.sources enable row level security;
alter table public.source_chunks enable row level security;
alter table public.facts enable row level security;
alter table public.style_profiles enable row level security;
alter table public.assets enable row level security;
alter table public.jobs enable row level security;
alter table public.ai_calls enable row level security;

-------------------------------------------------------------------------------
-- Policies and grants
-------------------------------------------------------------------------------

create policy sources_select on public.sources for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy sources_delete on public.sources for delete to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[])));
grant select, delete on public.sources to authenticated;

create policy source_chunks_select on public.source_chunks for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
grant select on public.source_chunks to authenticated;

create policy facts_select on public.facts for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy facts_update on public.facts for update to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[])))
  with check (workspace_id in (select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[])));
grant select on public.facts to authenticated;
grant update (subject, value_text, value_number, currency, value_date, status) on public.facts to authenticated;

create policy style_profiles_select on public.style_profiles for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
grant select on public.style_profiles to authenticated;

create policy assets_select on public.assets for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
grant select on public.assets to authenticated;

create policy ai_calls_select on public.ai_calls for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
grant select (id, workspace_id, task, provider, model, input_tokens, output_tokens, latency_ms, status, created_at)
  on public.ai_calls to authenticated;

-- Jobs are never visible to browser roles.

grant select, insert, update, delete on
  public.sources, public.source_chunks, public.facts, public.style_profiles,
  public.assets, public.jobs, public.ai_calls
  to service_role;

-- Who last changed a fact, and that a person changed it.
create function private.touch_fact()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if (select auth.uid()) is not null then
    new.updated_by := (select auth.uid());
    if new.subject is distinct from old.subject
      or new.value_text is distinct from old.value_text
      or new.value_number is distinct from old.value_number
      or new.currency is distinct from old.currency
      or new.value_date is distinct from old.value_date then
      new.edited := true;
    end if;
  end if;
  return new;
end;
$$;

create trigger facts_touch before update on public.facts
  for each row execute function private.touch_fact();

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger sources_touch before update on public.sources
  for each row execute function private.touch_updated_at();
create trigger jobs_touch before update on public.jobs
  for each row execute function private.touch_updated_at();
create trigger style_profiles_touch before update on public.style_profiles
  for each row execute function private.touch_updated_at();

-------------------------------------------------------------------------------
-- Job queue
-------------------------------------------------------------------------------

-- Enqueues a job once per dedupe key. Only called by the checked functions
-- below and by the job runner; never by browser roles directly.
create function private.enqueue_job(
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
    set status = 'queued', run_at = excluded.run_at, attempts = 0,
        locked_at = null, last_error = null, finished_at = null, payload = excluded.payload
    where public.jobs.status in ('done', 'failed');
$$;

revoke execute on function private.enqueue_job(uuid, public.job_type, jsonb, text, timestamptz) from public;
grant execute on function private.enqueue_job(uuid, public.job_type, jsonb, text, timestamptz) to service_role;

create function public.enqueue_job(
  ws uuid, job public.job_type, job_payload jsonb, key text, at timestamptz default now()
)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.enqueue_job(ws, job, job_payload, key, at);
$$;

revoke execute on function public.enqueue_job(uuid, public.job_type, jsonb, text, timestamptz) from public;
grant execute on function public.enqueue_job(uuid, public.job_type, jsonb, text, timestamptz) to service_role;

-- Claims due jobs, including any locked for over 10 minutes by a runner that
-- died. Concurrent runners never get the same job.
create function public.claim_jobs(batch int)
returns setof public.jobs
language sql
security definer
set search_path = ''
as $$
  update public.jobs j
  set status = 'running', locked_at = now(), attempts = j.attempts + 1
  where j.id in (
    select q.id from public.jobs q
    where (q.status = 'queued' and q.run_at <= now())
       or (q.status = 'running' and q.locked_at < now() - interval '10 minutes')
    order by q.run_at
    limit greatest(1, least(batch, 20))
    for update skip locked
  )
  returning j.*;
$$;

revoke execute on function public.claim_jobs(int) from public;
grant execute on function public.claim_jobs(int) to service_role;

-------------------------------------------------------------------------------
-- Adding sources. Owners and editors only; the functions decide the storage
-- path and the job, so nothing in the request can choose them.
-------------------------------------------------------------------------------

create function private.storage_name(raw text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(left(regexp_replace(lower(raw), '[^a-z0-9._-]+', '-', 'g'), 120), ''),
    'file'
  );
$$;

create function public.create_file_source(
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
  path := ws::text || '/' || new_id::text || '/' || private.storage_name(file_name);

  insert into public.sources (id, workspace_id, kind, role, title, mime, storage_path, size_bytes, status, created_by)
  values (new_id, ws, 'file', source_role, left(btrim(file_name), 300), file_mime, path, file_size, 'uploading', uid);

  return query select new_id, path;
end;
$$;

-- Called once the browser says the upload finished. The job checks the bytes.
create function public.finish_upload(source uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.sources;
begin
  perform private.current_user_id();
  select * into row from public.sources s where s.id = source;
  if row.id is null
    or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status <> 'uploading' then
    return;
  end if;

  update public.sources s set status = 'pending' where s.id = source;
  perform private.enqueue_job(row.workspace_id, 'ingest_extract',
    jsonb_build_object('source_id', source), 'ingest_extract:' || source::text);
end;
$$;

create function public.create_url_source(ws uuid, source_role public.source_role, source_url text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  existing uuid;
  new_id uuid;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select s.id into existing from public.sources s
  where s.workspace_id = ws and s.kind = 'url' and s.url = source_url and s.status <> 'failed';
  if existing is not null then
    return existing;
  end if;

  insert into public.sources (workspace_id, kind, role, title, url, status, created_by)
  values (ws, 'url', source_role, left(source_url, 300), source_url, 'pending', uid)
  returning id into new_id;

  perform private.enqueue_job(ws, 'ingest_extract',
    jsonb_build_object('source_id', new_id), 'ingest_extract:' || new_id::text);
  return new_id;
end;
$$;

-- Sends a failed or waiting source through ingestion again.
create function public.retry_source(source uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.sources;
begin
  perform private.current_user_id();
  select * into row from public.sources s where s.id = source;
  if row.id is null
    or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('failed', 'needs_model') then
    return;
  end if;

  update public.sources s set status = 'pending', error = null where s.id = source;
  perform private.enqueue_job(row.workspace_id, 'ingest_extract',
    jsonb_build_object('source_id', source), 'ingest_extract:' || source::text);
end;
$$;

-- Bytes stored by the workspace, for the storage quota. Pending uploads count
-- at their declared size until the job measures them.
create function public.workspace_storage_bytes(ws uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select sum(s.size_bytes) from public.sources s
    where s.workspace_id = ws and s.kind = 'file' and s.status <> 'failed'
  ), 0) + coalesce((
    select sum(a.size_bytes) from public.assets a
    where a.workspace_id = ws and a.source_id is null
  ), 0)
  where private.is_member(ws);
$$;

revoke execute on function private.storage_name(text) from public;
grant execute on function public.create_file_source(uuid, public.source_role, text, text, bigint) to authenticated;
grant execute on function public.finish_upload(uuid) to authenticated;
grant execute on function public.create_url_source(uuid, public.source_role, text) to authenticated;
grant execute on function public.retry_source(uuid) to authenticated;
grant execute on function public.workspace_storage_bytes(uuid) to authenticated;
