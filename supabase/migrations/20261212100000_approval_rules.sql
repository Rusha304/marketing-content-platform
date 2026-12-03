-- Approval rules: owners decide which posts only an owner may approve. A
-- refused attempt is logged (and owners are told), because the refusal is
-- returned instead of raised and so is not rolled back.

-------------------------------------------------------------------------------
-- What a post contains, for the rules to match on
-------------------------------------------------------------------------------

-- Written by the post check: whether the copy states a price, a discount or a date.
alter table public.post_variants
  add column signals text[] not null default '{}'
  check (signals <@ array['price', 'discount', 'date']::text[]);

-------------------------------------------------------------------------------
-- Rules
-------------------------------------------------------------------------------

/**
 * A rule's conditions: every key given must match (any of its values); an
 * empty object matches every post. A key is accepted here only once
 * rule_matches reads it, so no condition is ever silently ignored. Each value
 * is a list of 1 to 20 strings; anything else, nulls included, is invalid
 * (never null, which a check constraint would let through).
 */
create function private.valid_rule_match(m jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when m is null or jsonb_typeof(m) <> 'object' then false else coalesce(
    (select coalesce(bool_and(key in ('signals', 'channels', 'languages', 'objectives')), true) from jsonb_object_keys(m) key)
    and (select coalesce(bool_and(
          case when jsonb_typeof(value) = 'array'
            then jsonb_array_length(value) between 1 and 20
              and (select bool_and(jsonb_typeof(item) = 'string') from jsonb_array_elements(value) item)
            else false end), true)
        from jsonb_each(m))
    and (not m ? 'signals' or (select bool_and(v in ('price', 'discount', 'date')) from jsonb_array_elements_text(m -> 'signals') v))
    and (not m ? 'channels' or (select bool_and(v in ('bluesky', 'linkedin', 'instagram', 'facebook')) from jsonb_array_elements_text(m -> 'channels') v))
    and (not m ? 'objectives' or (select bool_and(v in ('promotion', 'launch', 'event', 'awareness')) from jsonb_array_elements_text(m -> 'objectives') v))
    and (not m ? 'languages' or (select bool_and(v ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$') from jsonb_array_elements_text(m -> 'languages') v)),
    false) end;
$$;

create table public.approval_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  enabled boolean not null default true,
  match jsonb not null default '{}'::jsonb check (private.valid_rule_match(match)),
  -- Owners can always approve; a rule can only narrow approval to them.
  approver_roles public.workspace_role[] not null default array['owner']::public.workspace_role[]
    check ('owner' = any (approver_roles) and approver_roles <@ array['owner', 'reviewer']::public.workspace_role[]),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index approval_rules_workspace_idx on public.approval_rules (workspace_id);

alter table public.approval_rules enable row level security;

create policy approval_rules_select on public.approval_rules
  for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

revoke insert, update, delete, truncate on public.approval_rules from anon, authenticated;
grant select on public.approval_rules to authenticated;
grant select, insert, update, delete on public.approval_rules to service_role;

/**
 * Whether a rule's conditions hold for a post (of a campaign with this
 * objective). A language matches its own tag in any case, and a bare language
 * covers its regional forms: "es" covers "es-MX", "pt-br" covers "pt-BR".
 */
create function private.rule_matches(m jsonb, post public.post_variants, campaign_objective public.campaign_objective)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (not m ? 'signals' or post.signals && array(select jsonb_array_elements_text(m -> 'signals')))
    and (not m ? 'channels' or post.channel::text in (select jsonb_array_elements_text(m -> 'channels')))
    and (not m ? 'languages' or exists (
      select 1 from jsonb_array_elements_text(m -> 'languages') v
      where lower(post.language) = lower(v) or lower(post.language) like lower(v) || '-%'))
    and (not m ? 'objectives' or campaign_objective::text in (select jsonb_array_elements_text(m -> 'objectives')));
$$;

/** The enabled rules that apply to a post. */
create function private.rules_for(post public.post_variants)
returns setof public.approval_rules
language sql
stable
security definer
set search_path = ''
as $$
  select r.*
  from public.approval_rules r
  join public.campaigns c on c.id = post.campaign_id
  where r.workspace_id = post.workspace_id
    and r.enabled
    and private.rule_matches(r.match, post, c.objective)
  order by r.created_at;
$$;

/** The roles that may approve a post: owners and reviewers, narrowed by every rule that applies. */
create function private.approving_roles(post public.post_variants)
returns public.workspace_role[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(role order by role), '{}')
  from unnest(array['owner', 'reviewer']::public.workspace_role[]) role
  where not exists (select 1 from private.rules_for(post) r where not (role = any (r.approver_roles)));
$$;

/** Who can approve a post now: members in an approving role, but not its submitter while someone else can. */
create function private.eligible_approvers(post public.post_variants)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with allowed as (
    select m.user_id
    from public.workspace_members m
    where m.workspace_id = post.workspace_id and m.role = any (private.approving_roles(post))
  )
  select coalesce(array_agg(a.user_id), '{}')
  from allowed a
  where a.user_id is distinct from post.submitted_by
     or not exists (select 1 from allowed other where other.user_id is distinct from post.submitted_by);
$$;

revoke execute on function private.rules_for(public.post_variants) from public;
revoke execute on function private.approving_roles(public.post_variants) from public;
revoke execute on function private.eligible_approvers(public.post_variants) from public;

/** For the review panel: which rules apply, who may approve, and whether the caller can. */
create function public.approval_requirements(post uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  roles public.workspace_role[];
begin
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  roles := private.approving_roles(row);
  return jsonb_build_object(
    'rules', coalesce((select jsonb_agg(r.name) from private.rules_for(row) r), '[]'::jsonb),
    'roles', to_jsonb(roles),
    'eligible', uid = any (private.eligible_approvers(row))
  );
end;
$$;

revoke execute on function public.approval_requirements(uuid) from public, anon;
grant execute on function public.approval_requirements(uuid) to authenticated;

/** How many posts not yet published a set of conditions would apply to (for the rule form). */
create function public.approval_rule_matches(ws uuid, conditions jsonb)
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not private.valid_rule_match(conditions) then
    raise exception 'invalid_rule' using errcode = '22023';
  end if;
  return (
    select count(*)
    from public.post_variants p
    join public.campaigns c on c.id = p.campaign_id
    where p.workspace_id = ws
      and p.status not in ('published')
      and private.rule_matches(conditions, p, c.objective)
  );
end;
$$;

revoke execute on function public.approval_rule_matches(uuid, jsonb) from public, anon;
grant execute on function public.approval_rule_matches(uuid, jsonb) to authenticated;

/** Creates or updates a rule. Owners only; a refusal is logged and returned. */
create function public.save_approval_rule(
  ws uuid,
  rule uuid,
  rule_name text,
  rule_enabled boolean,
  conditions jsonb,
  roles public.workspace_role[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  saved uuid;
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    return private.deny(ws, 'permission_denied', 'save_approval_rule', 'approval_rule', rule, 'not_owner');
  end if;
  if rule_name is null or char_length(btrim(rule_name)) not between 1 and 80
     or conditions is null or not private.valid_rule_match(conditions)
     or roles is null or not ('owner' = any (roles)) or not (roles <@ array['owner', 'reviewer']::public.workspace_role[]) then
    raise exception 'invalid_rule' using errcode = '22023';
  end if;
  if rule is null then
    insert into public.approval_rules (workspace_id, name, enabled, match, approver_roles, created_by)
    values (ws, btrim(rule_name), coalesce(rule_enabled, true), conditions, roles, uid)
    returning id into saved;
  else
    update public.approval_rules r
    set name = btrim(rule_name), enabled = coalesce(rule_enabled, r.enabled), match = conditions, approver_roles = roles, updated_at = now()
    where r.id = rule and r.workspace_id = ws
    returning id into saved;
    if saved is null then
      -- Deleted meanwhile (by another owner, or in another tab).
      return jsonb_build_object('ok', false, 'gone', true);
    end if;
  end if;
  perform private.audit(ws, uid, 'approval_rule.saved', 'approval_rule', saved,
    jsonb_build_object('name', btrim(rule_name), 'enabled', coalesce(rule_enabled, true), 'match', conditions, 'roles', roles));
  return jsonb_build_object('ok', true, 'id', saved);
end;
$$;

/** Deletes a rule. Owners only; a refusal is logged and returned. A rule already gone is reported, not refused. */
create function public.delete_approval_rule(ws uuid, rule uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.approval_rules;
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    return private.deny(ws, 'permission_denied', 'delete_approval_rule', 'approval_rule', rule, 'not_owner');
  end if;
  delete from public.approval_rules r where r.id = rule and r.workspace_id = ws returning * into row;
  if row.id is null then
    return jsonb_build_object('ok', false, 'gone', true);
  end if;
  perform private.audit(ws, uid, 'approval_rule.deleted', 'approval_rule', rule, jsonb_build_object('name', row.name));
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.save_approval_rule(uuid, uuid, text, boolean, jsonb, public.workspace_role[]) from public, anon;
grant execute on function public.save_approval_rule(uuid, uuid, text, boolean, jsonb, public.workspace_role[]) to authenticated;
revoke execute on function public.delete_approval_rule(uuid, uuid) from public, anon;
grant execute on function public.delete_approval_rule(uuid, uuid) to authenticated;

-------------------------------------------------------------------------------
-- Moving a post through review, with rules and logged refusals
-------------------------------------------------------------------------------

/** A refused review step: logged with high severity (owners hear of it) and returned. */
create function private.refuse_step(post public.post_variants, what public.security_event_kind, action_name text, why text, rule_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.log_security_event(post.workspace_id, auth.uid(), what, 'high', action_name, why, 'post_variant', post.id,
    jsonb_strip_nulls(jsonb_build_object('rule', rule_name, 'channel', post.channel, 'language', post.language)));
  return jsonb_strip_nulls(jsonb_build_object('ok', false, 'denied', why, 'rule', rule_name));
end;
$$;

revoke execute on function private.refuse_step(public.post_variants, public.security_event_kind, text, text, text) from public;

drop function public.transition_post(uuid, public.post_status);

-- Returns {"ok": true, "version_id": …} (the new version when approved), or
-- {"ok": false, "denied": reason, "rule": name} when the caller may not take
-- this step. Validation problems (wrong stage, open flags) still raise.
create function public.transition_post(post uuid, to_status public.post_status)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  caller_role public.workspace_role;
  solo boolean;
  roles public.workspace_role[];
  rule_name text;
  self_approval boolean := false;
  snapshot jsonb;
  next_version int;
  version_id uuid;
begin
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select m.role into caller_role from public.workspace_members m where m.workspace_id = row.workspace_id and m.user_id = uid;
  solo := private.member_count(row.workspace_id) = 1;

  if to_status = 'in_review' then
    if row.status not in ('draft', 'changes_requested') then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'editor') then
      return private.deny(row.workspace_id, 'permission_denied', 'submit', 'post_variant', post, 'role_cannot_submit');
    end if;
    if row.busy then
      raise exception 'post_busy' using errcode = '22023';
    end if;
    if row.checked_at is null then
      raise exception 'not_checked' using errcode = '22023';
    end if;
    update public.post_variants p
    set status = 'in_review', submitted_by = uid, submitted_at = now(), updated_at = now()
    where p.id = post
    returning * into row;
    -- Only the people who may approve it hear about it.
    perform private.notify(row, private.eligible_approvers(row), 'review_requested', uid);
    return jsonb_build_object('ok', true);
  end if;

  if to_status = 'changes_requested' then
    if row.status <> 'in_review' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'reviewer') then
      return private.deny(row.workspace_id, 'permission_denied', 'request_changes', 'post_variant', post, 'role_cannot_review');
    end if;
    update public.post_variants p set status = 'changes_requested', reviewer_id = uid, updated_at = now() where p.id = post;
    perform private.notify(row, array[row.submitted_by], 'changes_requested', uid);
    return jsonb_build_object('ok', true);
  end if;

  if to_status = 'draft' then
    -- Taking a submission back.
    if row.status <> 'in_review' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'editor') then
      return private.deny(row.workspace_id, 'permission_denied', 'take_back', 'post_variant', post, 'role_cannot_submit');
    end if;
    update public.post_variants p set status = 'draft', updated_at = now() where p.id = post;
    return jsonb_build_object('ok', true);
  end if;

  if to_status = 'approved' then
    if solo then
      -- The workspace's only member approves their own post, from any stage of review.
      if caller_role <> 'owner' then
        return private.refuse_step(row, 'permission_denied', 'approve', 'role_cannot_approve');
      end if;
      if row.status not in ('draft', 'in_review', 'changes_requested') then
        raise exception 'invalid_transition' using errcode = '22023';
      end if;
    else
      if row.status <> 'in_review' then
        raise exception 'invalid_transition' using errcode = '22023';
      end if;
      roles := private.approving_roles(row);
      if caller_role is null or not (caller_role = any (roles)) then
        if caller_role = 'reviewer' then
          -- A reviewer could approve this but for a rule.
          select r.name into rule_name from private.rules_for(row) r where not ('reviewer' = any (r.approver_roles)) limit 1;
          return private.refuse_step(row, 'approval_rule_denied', 'approve', 'rule_requires_owner', rule_name);
        end if;
        return private.refuse_step(row, 'permission_denied', 'approve', 'role_cannot_approve');
      end if;
      if row.submitted_by = uid then
        -- Someone else could approve it: they must. Otherwise the owner may, and it is recorded.
        if exists (
          select 1 from public.workspace_members m
          where m.workspace_id = row.workspace_id and m.user_id <> uid and m.role = any (roles)
        ) then
          return private.refuse_step(row, 'permission_denied', 'approve', 'own_post');
        end if;
        self_approval := true;
      end if;
    end if;
    if row.busy then
      raise exception 'post_busy' using errcode = '22023';
    end if;
    if row.checked_at is null then
      raise exception 'not_checked' using errcode = '22023';
    end if;
    if exists (select 1 from public.flags f where f.post_variant_id = post and f.status = 'open') then
      raise exception 'open_flags' using errcode = '22023';
    end if;

    snapshot := private.post_snapshot(row);
    select coalesce(max(v.version), 0) + 1 into next_version from public.post_versions v where v.post_variant_id = post;
    insert into public.post_versions (workspace_id, post_variant_id, version, snapshot, content_hash, created_by)
    values (row.workspace_id, post, next_version, snapshot,
      encode(extensions.digest(convert_to(snapshot::text, 'UTF8'), 'sha256'), 'hex'), uid)
    returning id into version_id;
    update public.post_variants p
    set status = 'approved', approved_version_id = version_id, approved_by = uid, approved_at = now(),
        reviewer_id = uid, updated_at = now()
    where p.id = post;
    perform private.audit(row.workspace_id, uid, case when self_approval then 'post.self_approved' else 'post.approved' end,
      'post_variant', post, jsonb_build_object('version', next_version, 'version_id', version_id));
    perform private.notify(row, array[row.submitted_by], 'approved', uid);
    return jsonb_build_object('ok', true, 'version_id', version_id);
  end if;

  raise exception 'invalid_transition' using errcode = '22023';
end;
$$;

revoke execute on function public.transition_post(uuid, public.post_status) from public, anon;
grant execute on function public.transition_post(uuid, public.post_status) to authenticated;

-------------------------------------------------------------------------------
-- Posts checked before signals existed
-------------------------------------------------------------------------------

-- Checked again before anyone can approve them, so a rule sees what they state.
-- Busy posts are being rewritten and are checked again when that ends.
select private.enqueue_job(p.workspace_id, 'check_post', jsonb_build_object('post_id', p.id, 'campaign_id', p.campaign_id),
  'check_post:' || p.id::text)
from public.post_variants p
where p.status in ('draft', 'in_review', 'changes_requested') and p.checked_at is not null and not p.busy;

update public.post_variants p set checked_at = null
where p.status in ('draft', 'in_review', 'changes_requested') and p.checked_at is not null and not p.busy;
