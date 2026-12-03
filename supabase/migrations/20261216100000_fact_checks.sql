-- Independent fact checks. Every extracted fact is checked two more ways before
-- the AI may use it without a person:
-- 1. grounding: its value appears in the text it was read from;
-- 2. a second, independent reading of the same text that must agree;
-- 3. across sources: the same subject and attribute with another value
--    elsewhere is a conflict.
-- Prices, discounts and dates, and any fact the checks do not agree on, wait
-- for a person. The checks run in the job runner (lib/jobs/handlers/crosscheck.ts);
-- this migration holds what they write and what reads it.

-------------------------------------------------------------------------------
-- Types and tables
-------------------------------------------------------------------------------

create type public.fact_check_status as enum ('unchecked', 'agreed', 'disagreed', 'ungrounded', 'conflict');
create type public.fact_conflict_status as enum ('open', 'resolved');

-- Facts from different sources that say different things about the same
-- subject and attribute. Open conflicts are worked out again by the job
-- runner whenever facts change; resolved ones stay as a record of the choice.
create table public.fact_conflicts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  attribute public.fact_attribute not null,
  -- The subject as one of the facts words it, for the heading.
  subject text not null check (char_length(subject) between 1 and 300),
  status public.fact_conflict_status not null default 'open',
  chosen_fact_id uuid,
  -- The facts a person decided about. A later group made only of these is
  -- not a new conflict; one with a fact they have not seen is.
  members uuid[] not null default '{}' check (cardinality(members) <= 500),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check ((status = 'resolved') = (resolved_at is not null))
);

create index fact_conflicts_workspace_idx on public.fact_conflicts (workspace_id, status, created_at desc);

alter table public.facts
  add column check_status public.fact_check_status not null default 'unchecked',
  -- What each check found: {"grounding": {...}, "second": {...}, "checkedAt": "..."}.
  add column checks jsonb not null default '{}'::jsonb
    check (jsonb_typeof(checks) = 'object' and octet_length(checks::text) <= 8192),
  add column conflict_id uuid,
  -- Whether the value states an amount, a percentage or a date as the claim
  -- check reads it ("20% off" filed under "other" does). Written by the
  -- checks; true until they have read it, so an unread value counts as one.
  add column states_money_or_date boolean not null default true,
  -- True when a person must confirm the fact before the AI may use it: every
  -- price, discount and date (a fact with a date or a currency, or whose value
  -- states one, counts whatever its attribute), and every fact whose status
  -- is not agreed.
  add column needs_person boolean generated always as (
    attribute in ('price', 'discount', 'promo_start_date', 'promo_end_date')
    or value_date is not null
    or currency is not null
    or states_money_or_date
    or check_status <> 'agreed'
  ) stored,
  -- A conflict in another workspace can never be named.
  add constraint facts_conflict_fkey foreign key (workspace_id, conflict_id)
    references public.fact_conflicts (workspace_id, id) on delete set null (conflict_id);

alter table public.fact_conflicts
  add constraint fact_conflicts_chosen_fkey foreign key (chosen_fact_id)
    references public.facts (id) on delete set null;

create index facts_conflict_idx on public.facts (conflict_id) where conflict_id is not null;
create index facts_review_idx on public.facts (workspace_id, status, needs_person);

alter table public.fact_conflicts enable row level security;

create policy fact_conflicts_select on public.fact_conflicts for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
grant select on public.fact_conflicts to authenticated;
grant select, insert, update, delete on public.fact_conflicts to service_role;

create trigger fact_conflicts_touch before update on public.fact_conflicts
  for each row execute function private.touch_updated_at();

-------------------------------------------------------------------------------
-- Keeping checks honest
-------------------------------------------------------------------------------

-- A changed value has not been checked: what the checks found was about the
-- old one. Without this, a fact a person corrected and later sent back to
-- review would keep an "agreed" it never earned.
create function private.fact_checks_follow_value()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.subject is distinct from old.subject
    or new.attribute is distinct from old.attribute
    or new.value_text is distinct from old.value_text
    or new.value_number is distinct from old.value_number
    or new.currency is distinct from old.currency
    or new.value_date is distinct from old.value_date then
    new.check_status := 'unchecked';
    new.checks := '{}'::jsonb;
    new.states_money_or_date := true;
  end if;
  return new;
end;
$$;

revoke execute on function private.fact_checks_follow_value() from public;

create trigger facts_checks_follow_value before update on public.facts
  for each row execute function private.fact_checks_follow_value();

-- When a person decides about a fact or changes it, or a source goes, the
-- conflicts between sources are worked out again, and posts that cite the
-- fact or whose missing detail was waiting for it are checked again. The job runner's own
-- writes (check results) do not touch these columns, so they never start it.
create function private.fact_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  fact public.facts := coalesce(new, old);
  post record;
begin
  -- A workspace being deleted takes its facts with it; there is nothing to queue.
  if not exists (select 1 from public.workspaces w where w.id = fact.workspace_id) then
    return null;
  end if;
  if fact.source_id is not null then
    perform private.enqueue_job(fact.workspace_id, 'crosscheck_facts', jsonb_build_object('scope', 'conflicts'),
      'crosscheck_facts:conflicts:' || fact.workspace_id::text);
  end if;
  -- Checked again: posts whose missing detail waits for this fact, and posts that cite it, which a
  -- rejection, a correction or a deletion may leave stating something nothing backs any more. Approved
  -- and later posts keep the version that was approved.
  for post in
    select distinct f.post_variant_id as id, f.campaign_id from public.flags f
    where f.workspace_id = fact.workspace_id and f.kind = 'missing_fact' and f.status = 'open'
      and f.detail -> 'facts' ? fact.id::text
    union
    select p.id, p.campaign_id from public.post_variants p
    where p.workspace_id = fact.workspace_id and p.status in ('draft', 'in_review', 'changes_requested')
      and p.claims @> jsonb_build_array(jsonb_build_object('factId', fact.id::text))
  loop
    perform private.enqueue_job(fact.workspace_id, 'check_post',
      jsonb_build_object('post_id', post.id, 'campaign_id', post.campaign_id), 'check_post:' || post.id::text);
  end loop;
  return null;
end;
$$;

revoke execute on function private.fact_changed() from public;

create trigger facts_changed after update of status, subject, attribute, value_text, value_number, currency, value_date
  on public.facts for each row execute function private.fact_changed();
create trigger facts_removed after delete on public.facts
  for each row execute function private.fact_changed();

-------------------------------------------------------------------------------
-- What a campaign may use
-------------------------------------------------------------------------------

-- As before, plus the gate: a source's fact is used only once a person
-- confirmed it, or when it needs no person (the checks agreed and it is not a
-- price, discount or date).
create or replace function public.campaign_facts(campaign uuid, query extensions.vector(768), k int)
returns table (
  id uuid, source_id uuid, subject text, attribute public.fact_attribute, value_text text, value_number numeric,
  currency text, value_date date, status public.fact_status, page int, distance float8
)
language sql
stable
set search_path = ''
as $$
  with usable as (
    select f.*, (ch.embedding operator(extensions.<=>) query)::float8 as distance
    from public.facts f
    left join public.source_chunks ch on ch.id = f.chunk_id
    where f.source_id in (select cs.source_id from public.campaign_sources cs where cs.campaign_id = campaign)
      and (f.status = 'confirmed' or (f.status = 'extracted' and not f.needs_person))
  ),
  ranked as (
    select * from usable order by distance nulls last, created_at limit greatest(1, least(k, 200))
  ),
  related as (
    select * from usable u
    where u.attribute in ('price', 'discount', 'promo_start_date', 'promo_end_date')
      and u.subject in (select r.subject from ranked r)
  ),
  manual as (
    select f.*, null::float8 as distance from public.facts f
    where f.campaign_id = campaign and f.status = 'confirmed'
  ),
  chosen as (
    select * from ranked union select * from related union select * from manual
  )
  select distinct on (c.id) c.id, c.source_id, c.subject, c.attribute, c.value_text, c.value_number, c.currency,
    c.value_date, c.status, c.page, c.distance
  from chosen c
  order by c.id;
$$;

-------------------------------------------------------------------------------
-- People's decisions
-------------------------------------------------------------------------------

-- "Use this value": confirms one fact of an open conflict, and any other fact
-- in it that states the same value, and rejects the rest, in one step. With
-- no fact, "Keep both": the facts are about different things, so the conflict
-- closes and every fact keeps its status (unconfirmed ones still wait for a
-- person). `seen` is the facts the person was shown: when the conflict has
-- changed since (a new source joined it), nothing is decided.
--
-- The decision records the facts it covers (members). "Keep both" covers the
-- facts seen, so a later fact with another value opens a new conflict; "Use
-- this value" covers the facts it confirmed, so a rejected fact that comes
-- back opens one too.
create function public.resolve_fact_conflict(conflict uuid, fact uuid default null, seen uuid[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.fact_conflicts;
  chosen public.facts;
  linked uuid[];
  kept uuid[];
begin
  select * into row from public.fact_conflicts c where c.id = conflict for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status <> 'open' then
    raise exception 'conflict_closed' using errcode = '22023';
  end if;
  linked := array(select f.id from public.facts f where f.conflict_id = conflict and f.status <> 'rejected' order by f.id);
  if (fact is null and seen is null)
    or (seen is not null and array(select distinct s from unnest(seen) s order by s) is distinct from linked) then
    raise exception 'conflict_changed' using errcode = '22023';
  end if;

  if fact is null then
    update public.fact_conflicts c
    set status = 'resolved', chosen_fact_id = null, resolved_by = uid, resolved_at = now(), members = linked
    where c.id = conflict;
    perform private.audit(row.workspace_id, uid, 'fact.conflict_kept', 'fact_conflict', conflict,
      jsonb_build_object('attribute', row.attribute, 'subject', row.subject));
    -- No fact changed, so nothing else queues the pass that lifts their conflict status.
    perform private.enqueue_job(row.workspace_id, 'crosscheck_facts', jsonb_build_object('scope', 'conflicts'),
      'crosscheck_facts:conflicts:' || row.workspace_id::text);
    return;
  end if;

  select * into chosen from public.facts f where f.id = fact and f.conflict_id = conflict and f.status <> 'rejected';
  if chosen.id is null then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  -- Facts stating the chosen value: by its number, currency and date when it
  -- has them, else by its wording.
  kept := array(
    select f.id from public.facts f
    where f.conflict_id = conflict and f.status <> 'rejected'
      and (f.id = chosen.id or (
        case when chosen.value_number is not null or chosen.value_date is not null then
          f.value_number is not distinct from chosen.value_number
          and f.currency is not distinct from chosen.currency
          and f.value_date is not distinct from chosen.value_date
        else lower(btrim(f.value_text)) = lower(btrim(chosen.value_text)) end))
    order by f.id
  );
  update public.facts f set status = 'confirmed' where f.id = any (kept) and f.status <> 'confirmed';
  update public.facts f set status = 'rejected'
  where f.conflict_id = conflict and f.status <> 'rejected' and not (f.id = any (kept));
  update public.fact_conflicts c
  set status = 'resolved', chosen_fact_id = chosen.id, resolved_by = uid, resolved_at = now(), members = kept
  where c.id = conflict;
  perform private.audit(row.workspace_id, uid, 'fact.conflict_resolved', 'fact', chosen.id,
    jsonb_build_object('conflict', conflict, 'attribute', row.attribute, 'subject', row.subject,
      'value', left(chosen.value_text, 200)));
end;
$$;

revoke execute on function public.resolve_fact_conflict(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.resolve_fact_conflict(uuid, uuid, uuid[]) to authenticated;

-- Writes a ready campaign's posts again from the facts as they are now (after
-- a person confirmed what was waiting, say). Every post is replaced, so it is
-- refused once any post is past draft (in review, with changes asked for, or
-- further) or is being changed. The posts are locked for the check and then
-- marked busy, which review refuses, so none can be submitted or approved
-- while the job waits to replace them.
create function public.write_campaign_again(campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.campaigns;
begin
  perform private.current_user_id();
  select * into row from public.campaigns c where c.id = campaign for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status <> 'ready' then
    raise exception 'campaign_busy' using errcode = '22023';
  end if;
  perform 1 from public.post_variants p where p.campaign_id = campaign for update;
  if exists (
    select 1 from public.post_variants p
    where p.campaign_id = campaign and (p.busy or p.status <> 'draft')
  ) then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');
  update public.post_variants p set busy = true where p.campaign_id = campaign;
  update public.campaigns c set status = 'generating', error_code = null, error_params = '{}' where c.id = campaign;
  perform private.enqueue_job(row.workspace_id, 'generate_campaign', jsonb_build_object('campaign_id', campaign),
    'generate_campaign:' || campaign::text);
end;
$$;

revoke execute on function public.write_campaign_again(uuid) from public, anon;
grant execute on function public.write_campaign_again(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Facts read before this migration
-------------------------------------------------------------------------------

-- They were never checked, so they wait for a person until their source's
-- check has run. Queue one for every ready fact source that has some.
do $$
declare
  found record;
begin
  for found in
    select distinct f.workspace_id, f.source_id from public.facts f
    join public.sources s on s.id = f.source_id
    where s.status = 'ready' and f.status <> 'rejected'
  loop
    perform private.enqueue_job(found.workspace_id, 'crosscheck_facts',
      jsonb_build_object('source', found.source_id, 'after', -1), 'crosscheck_facts:' || found.source_id::text || ':-1');
  end loop;
end;
$$;
