-- Text typed into a graphic is copy, so saving it runs the same checks as a
-- rewrite: the deterministic check on the post and, on a ready campaign, the
-- model's statement check for its language.

create or replace function public.save_design(post uuid, design jsonb, base_revision int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.post_variants;
  current public.designs;
  photo text;
  next_revision int;
begin
  select * into target from public.post_variants p where p.id = post;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  if target.busy then
    raise exception 'post_busy' using errcode = '22023';
  end if;

  if design is null or jsonb_typeof(design) <> 'object' or octet_length(design::text) > 64000
    or design ->> 'version' is distinct from '1'
    or not (design ->> 'template' = any (private.template_keys()))
    or jsonb_typeof(coalesce(design -> 'text', '{}'::jsonb)) <> 'object'
    or jsonb_typeof(coalesce(design -> 'frames', '{}'::jsonb)) <> 'object'
    or exists (
      select 1 from jsonb_each(coalesce(design -> 'text', '{}'::jsonb)) t
      where jsonb_typeof(t.value) <> 'string' or char_length(t.value #>> '{}') > 500
    ) then
    raise exception 'invalid_design' using errcode = '22023';
  end if;

  select * into current from public.designs d where d.post_variant_id = post for update;

  -- A new photo must be one of this workspace's assets. The photo already
  -- stored may have been deleted since; keeping it must not block every save.
  photo := design ->> 'photo';
  if photo is not null and photo is distinct from current.scene ->> 'photo' and not exists (
    select 1 from public.assets a where a.id::text = photo and a.workspace_id = target.workspace_id
  ) then
    raise exception 'invalid_design' using errcode = '22023';
  end if;
  if current.id is null then
    insert into public.designs (workspace_id, post_variant_id, template_key, scene, updated_by)
    values (target.workspace_id, post, design ->> 'template', design, uid)
    returning revision into next_revision;
  else
    if current.revision <> base_revision then
      raise exception 'stale_design' using errcode = '40001';
    end if;
    update public.designs d
    set scene = design, template_key = design ->> 'template', revision = d.revision + 1,
        updated_by = uid, updated_at = now()
    where d.id = current.id
    returning revision into next_revision;
  end if;

  -- Typed text is copy too: check the post again when it changed.
  if current.id is null or coalesce(current.scene -> 'text', '{}'::jsonb) <> coalesce(design -> 'text', '{}'::jsonb) then
    -- Claims the deterministic check found are found again from the new text;
    -- ones only the old text made go. Statements a model flagged, and claims a
    -- person marked checked, stay.
    delete from public.flags f
    where f.post_variant_id = post and f.kind = 'unverified_claim' and f.status = 'open'
      and coalesce(f.detail ->> 'kind', '') <> 'statement';
    update public.post_variants p set checked_at = null where p.id = post;
    perform private.enqueue_job(target.workspace_id, 'check_post',
      jsonb_build_object('post_id', post, 'campaign_id', target.campaign_id), 'check_post:' || post::text);
    -- And, as after a rewrite, the model looks for unsupported statements in
    -- that language's posts; while the campaign is still being written, that
    -- check runs when it becomes ready anyway.
    if exists (select 1 from public.campaigns c where c.id = target.campaign_id and c.status = 'ready') then
      perform private.enqueue_job(target.workspace_id, 'verify_claims',
        jsonb_build_object('campaign_id', target.campaign_id, 'language', target.language),
        'verify_claims:' || target.campaign_id::text || ':' || target.language);
    end if;
  end if;
  return next_revision;
end;
$$;

revoke execute on function public.save_design(uuid, jsonb, int) from public, anon;
grant execute on function public.save_design(uuid, jsonb, int) to authenticated;
