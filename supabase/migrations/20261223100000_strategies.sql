-- M17: saved strategies, recommendations and experiments.
-- Strategies are filters people save and compare. Recommendations are
-- computed by a job from measured results (lib/analytics/recommend.ts) and
-- only phrased by a model. An experiment runs one campaign per content type
-- from the same brief.

create type public.recommendation_kind as enum ('do_more', 'do_less', 'try');
create type public.experiment_status as enum ('running', 'complete', 'cancelled');

-- The dimensions a strategy filters on, each a list of at most 20 values.
create function private.valid_strategy(definition jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(definition) = 'object'
    and octet_length(definition::text) <= 4000
    and not exists (
      select 1 from jsonb_each(definition) e
      where e.key not in ('contentTypes', 'mediaKinds', 'languages', 'providers', 'accounts', 'weekdays', 'dayparts', 'tones', 'campaigns')
        or jsonb_typeof(e.value) <> 'array'
        or jsonb_array_length(e.value) > 20
    );
$$;

revoke execute on function private.valid_strategy(jsonb) from public;
grant execute on function private.valid_strategy(jsonb) to authenticated, service_role;

create table public.strategies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  definition jsonb not null check (private.valid_strategy(definition)),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create index strategies_workspace_idx on public.strategies (workspace_id, created_at);

create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The metric, dimensions and values, stable from one run to the next.
  key text not null check (char_length(key) between 1 and 300),
  kind public.recommendation_kind not null,
  metric text not null check (metric in ('views', 'engagement')),
  dimension text not null check (char_length(dimension) between 1 and 100),
  value jsonb not null check (jsonb_typeof(value) = 'object' and octet_length(value::text) <= 1000),
  -- The numbers every card shows: n, median lift, interval, shrunk estimate...
  evidence jsonb not null check (jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 8000),
  -- Model-written wording per interface language, kept only when its numbers matched the evidence.
  phrasing jsonb not null default '{}'::jsonb check (jsonb_typeof(phrasing) = 'object' and octet_length(phrasing::text) <= 4000),
  phrased_by text not null default 'template' check (phrased_by in ('model', 'template')),
  -- active: in the latest run; stale: no longer supported by the data; dismissed: a person set it aside.
  status text not null default 'active' check (status in ('active', 'stale', 'dismissed')),
  -- What campaigns started from it went on to do, once their posts matured.
  actual jsonb check (actual is null or (jsonb_typeof(actual) = 'object' and octet_length(actual::text) <= 2000)),
  computed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, key),
  unique (workspace_id, id)
);

create table public.experiments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  status public.experiment_status not null default 'running',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create table public.experiment_arms (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  experiment_id uuid not null,
  content_type public.content_type not null,
  position int not null check (position between 0 and 3),
  campaign_id uuid references public.campaigns (id) on delete set null,
  unique (experiment_id, content_type),
  unique (experiment_id, position),
  unique (workspace_id, id),
  foreign key (workspace_id, experiment_id) references public.experiments (workspace_id, id) on delete cascade
);

-- The links M15 left without keys. Each stays inside its workspace, and is
-- cleared, not cascaded, when what it points to goes.
alter table public.campaigns
  add constraint campaigns_recommendation_fkey foreign key (workspace_id, recommendation_id)
    references public.recommendations (workspace_id, id) on delete set null (recommendation_id),
  add constraint campaigns_experiment_arm_fkey foreign key (workspace_id, experiment_arm_id)
    references public.experiment_arms (workspace_id, id) on delete set null (experiment_arm_id);

create index campaigns_recommendation_idx on public.campaigns (recommendation_id) where recommendation_id is not null;

create trigger strategies_touch before update on public.strategies
  for each row execute function private.touch_updated_at();
create trigger recommendations_touch before update on public.recommendations
  for each row execute function private.touch_updated_at();
create trigger experiments_touch before update on public.experiments
  for each row execute function private.touch_updated_at();

-------------------------------------------------------------------------------
-- Row-level security: members read; writes go through the functions below
-------------------------------------------------------------------------------

alter table public.strategies enable row level security;
alter table public.recommendations enable row level security;
alter table public.experiments enable row level security;
alter table public.experiment_arms enable row level security;

create policy strategies_select on public.strategies for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy recommendations_select on public.recommendations for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy experiments_select on public.experiments for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy experiment_arms_select on public.experiment_arms for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.strategies, public.recommendations, public.experiments, public.experiment_arms to authenticated;
grant select, insert, update, delete on public.strategies, public.recommendations, public.experiments, public.experiment_arms
  to service_role;

-------------------------------------------------------------------------------
-- Strategies (owners and editors)
-------------------------------------------------------------------------------

-- Saves a new strategy (strategy null) or renames and redefines one.
create function public.save_strategy(ws uuid, strategy uuid, strategy_name text, strategy_definition jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  saved uuid;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if strategy is null then
    if (select count(*) from public.strategies s where s.workspace_id = ws) >= 50 then
      raise exception 'too_many' using errcode = '22023';
    end if;
    insert into public.strategies (workspace_id, name, definition, created_by)
    values (ws, btrim(strategy_name), strategy_definition, uid)
    returning id into saved;
  else
    update public.strategies s set name = btrim(strategy_name), definition = strategy_definition
    where s.id = strategy and s.workspace_id = ws
    returning id into saved;
    if saved is null then
      raise exception 'not_found' using errcode = '22023';
    end if;
  end if;
  perform private.audit(ws, uid, 'strategy.saved', 'strategy', saved, jsonb_build_object('name', btrim(strategy_name)));
  return saved;
end;
$$;

create function public.delete_strategy(strategy uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.strategies;
begin
  select * into row from public.strategies s where s.id = strategy;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from public.strategies s where s.id = strategy;
  perform private.audit(row.workspace_id, uid, 'strategy.deleted', 'strategy', strategy, jsonb_build_object('name', row.name));
end;
$$;

-------------------------------------------------------------------------------
-- Recommendations
-------------------------------------------------------------------------------

-- Computes again now ("Refresh"). Owners and editors, four times an hour each.
create function public.refresh_recommendations(ws uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('recommendations', 4, interval '1 hour');
  perform private.enqueue_job(ws, 'compute_recommendations', '{}'::jsonb, 'compute_recommendations:' || ws::text);
end;
$$;

-- Sets a card aside; the next run keeps it aside.
create function public.dismiss_recommendation(recommendation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.recommendations;
begin
  select * into row from public.recommendations r where r.id = recommendation;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.recommendations r set status = 'dismissed' where r.id = recommendation;
  perform private.audit(row.workspace_id, uid, 'recommendation.dismissed', 'recommendation', recommendation,
    jsonb_build_object('key', row.key));
end;
$$;

-- Nightly, for every workspace with something to measure.
create function private.enqueue_recommendations()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid;
begin
  for ws in select distinct i.workspace_id from public.content_items i loop
    perform private.enqueue_job(ws, 'compute_recommendations', '{}'::jsonb, 'compute_recommendations:' || ws::text);
  end loop;
end;
$$;

revoke execute on function private.enqueue_recommendations() from public;

select cron.schedule('recommendations', '53 2 * * *', $$ select private.enqueue_recommendations() $$);

-------------------------------------------------------------------------------
-- Creating a campaign, now optionally from a recommendation
-------------------------------------------------------------------------------

drop function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone
);

create function public.create_campaign(
  ws uuid,
  campaign_name text,
  campaign_audience text,
  campaign_objective public.campaign_objective,
  campaign_objective_details text,
  campaign_languages text[],
  campaign_channels public.channel[],
  campaign_action public.desired_action,
  campaign_link text,
  campaign_message text,
  source_ids uuid[],
  campaign_content_type public.content_type default null,
  campaign_tone public.content_tone default null,
  recommendation uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  new_id uuid;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');

  -- Only the workspace's own fact sources that are ready.
  if cardinality(coalesce(source_ids, '{}')) > 50
    or exists (
      select 1 from unnest(coalesce(source_ids, '{}')) as chosen(id)
      where not exists (
        select 1 from public.sources s
        where s.id = chosen.id and s.workspace_id = ws and s.role = 'fact_source' and s.status = 'ready'
      )
    ) then
    raise exception 'invalid_sources' using errcode = '22023';
  end if;
  -- Only one of this workspace's own recommendations.
  if recommendation is not null
    and not exists (select 1 from public.recommendations r where r.id = recommendation and r.workspace_id = ws) then
    raise exception 'invalid_recommendation' using errcode = '22023';
  end if;

  insert into public.campaigns (
    workspace_id, name, audience, objective, objective_details, languages, channels,
    desired_action, target_url, key_message, content_type, tone, recommendation_id, status, created_by
  ) values (
    ws, btrim(campaign_name), btrim(campaign_audience), campaign_objective, nullif(btrim(campaign_objective_details), ''),
    campaign_languages, campaign_channels, campaign_action, nullif(btrim(campaign_link), ''),
    nullif(btrim(campaign_message), ''), campaign_content_type, campaign_tone, recommendation, 'generating', uid
  ) returning id into new_id;

  insert into public.campaign_sources (campaign_id, source_id, workspace_id)
  select new_id, chosen.id, ws from (select distinct unnest(coalesce(source_ids, '{}')) as id) chosen;

  perform private.enqueue_job(ws, 'generate_campaign', jsonb_build_object('campaign_id', new_id),
    'generate_campaign:' || new_id::text);
  return new_id;
end;
$$;

-------------------------------------------------------------------------------
-- Experiments
-------------------------------------------------------------------------------

-- One campaign per content type from the same brief, each linked to its arm.
-- `arm_names` are the campaigns' names, written by the app in the person's
-- language.
create function public.start_experiment(
  ws uuid,
  experiment_name text,
  arm_types public.content_type[],
  arm_names text[],
  campaign_audience text,
  campaign_objective public.campaign_objective,
  campaign_objective_details text,
  campaign_languages text[],
  campaign_channels public.channel[],
  campaign_action public.desired_action,
  campaign_link text,
  campaign_message text,
  source_ids uuid[],
  campaign_tone public.content_tone default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  experiment uuid;
  arm uuid;
  campaign uuid;
  i int;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if cardinality(coalesce(arm_types, '{}')) not between 2 and 4
    or cardinality(arm_names) is distinct from cardinality(arm_types)
    or not private.no_duplicates(arm_types)
    or array_position(arm_types, null) is not null
    or exists (select 1 from unnest(arm_names) n where n is null or char_length(btrim(n)) not between 1 and 120) then
    raise exception 'invalid_arms' using errcode = '22023';
  end if;

  insert into public.experiments (workspace_id, name, created_by)
  values (ws, btrim(experiment_name), uid)
  returning id into experiment;

  for i in 1 .. cardinality(arm_types) loop
    campaign := public.create_campaign(
      ws, arm_names[i], campaign_audience, campaign_objective, campaign_objective_details, campaign_languages,
      campaign_channels, campaign_action, campaign_link, campaign_message, source_ids, arm_types[i], campaign_tone, null
    );
    insert into public.experiment_arms (workspace_id, experiment_id, content_type, position, campaign_id)
    values (ws, experiment, arm_types[i], i - 1, campaign)
    returning id into arm;
    update public.campaigns c set experiment_arm_id = arm where c.id = campaign;
  end loop;

  perform private.audit(ws, uid, 'experiment.started', 'experiment', experiment,
    jsonb_build_object('name', btrim(experiment_name), 'types', to_jsonb(arm_types)));
  return experiment;
end;
$$;

create function public.end_experiment(experiment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.experiments;
begin
  select * into row from public.experiments e where e.id = experiment;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status <> 'running' then
    return;
  end if;
  update public.experiments e set status = 'complete' where e.id = experiment;
  perform private.audit(row.workspace_id, uid, 'experiment.ended', 'experiment', experiment, jsonb_build_object('name', row.name));
end;
$$;

-------------------------------------------------------------------------------
-- Grants
-------------------------------------------------------------------------------

revoke execute on function public.save_strategy(uuid, uuid, text, jsonb) from public, anon;
revoke execute on function public.delete_strategy(uuid) from public, anon;
revoke execute on function public.refresh_recommendations(uuid) from public, anon;
revoke execute on function public.dismiss_recommendation(uuid) from public, anon;
revoke execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid
) from public, anon;
revoke execute on function public.start_experiment(
  uuid, text, public.content_type[], text[], text, public.campaign_objective, text, text[], public.channel[],
  public.desired_action, text, text, uuid[], public.content_tone
) from public, anon;
revoke execute on function public.end_experiment(uuid) from public, anon;

grant execute on function public.save_strategy(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.delete_strategy(uuid) to authenticated;
grant execute on function public.refresh_recommendations(uuid) to authenticated;
grant execute on function public.dismiss_recommendation(uuid) to authenticated;
grant execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid
) to authenticated;
grant execute on function public.start_experiment(
  uuid, text, public.content_type[], text[], text, public.campaign_objective, text, text[], public.channel[],
  public.desired_action, text, text, uuid[], public.content_tone
) to authenticated;
grant execute on function public.end_experiment(uuid) to authenticated;
