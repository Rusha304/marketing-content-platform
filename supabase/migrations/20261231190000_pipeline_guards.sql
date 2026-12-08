-- The AI pipeline's states, enforced in the database as well as in the jobs:
--
-- - A post the pipeline is still on (designing, awaiting its previews,
--   reviewing, polishing) cannot be submitted, approved, edited, redesigned
--   or rewritten by a person: each says it is busy, as for a rewrite.
-- - A person's copy edit makes the graphic follow it: the AI's words for the
--   graphic give way where the copy they came from changed.
-- - The review's description of the graphic (alt text) is frozen with the
--   approved version, which publishing reads, and cleared when the copy or
--   the design changes.
-- - Previews are drawn only from final words (checked, not being
--   rewritten), each workspace keeps at most 100 MB of them, and claims are
--   rate-limited.

-------------------------------------------------------------------------------
-- Submitting and approving
-------------------------------------------------------------------------------

create or replace function public.transition_post(post uuid, to_status public.post_status)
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
    -- Busy too while the AI pipeline is still on it (designing, reviewing, polishing).
    if row.busy or row.review_state not in ('passed', 'attention') then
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
      -- The workspace's only active member approves their own post, from any stage of review.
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
        -- While another active member may approve it, they must. Otherwise the owner may, and it is recorded.
        if not (uid = any (private.eligible_approvers(row))) then
          return private.refuse_step(row, 'permission_denied', 'approve', 'own_post');
        end if;
        self_approval := true;
      end if;
    end if;
    -- Busy too while the AI pipeline is still on it (designing, reviewing, polishing).
    if row.busy or row.review_state not in ('passed', 'attention') then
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

-------------------------------------------------------------------------------
-- Editing, redesigning and rewriting
-------------------------------------------------------------------------------

create or replace function public.edit_post(
  post uuid,
  new_headline text,
  new_caption text,
  new_cta text,
  new_link text,
  new_hashtags text[],
  new_slides jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
  clean_link text := nullif(btrim(coalesce(new_link, '')), '');
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- Busy too while the AI pipeline is still on it (designing, reviewing, polishing).
  if row.busy or row.review_state not in ('passed', 'attention') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  if char_length(coalesce(new_headline, '')) > 300
    or char_length(coalesce(new_caption, '')) > 5000
    or char_length(coalesce(new_cta, '')) > 120
    or char_length(coalesce(clean_link, '')) > 2048
    or (clean_link is not null and clean_link !~ '^https?://[^\s]+$')
    or coalesce(array_length(new_hashtags, 1), 0) > 30
    or exists (select 1 from unnest(coalesce(new_hashtags, '{}')) t where char_length(t) not between 1 and 100 or t ~ '[\s#]')
    or new_slides is null or jsonb_typeof(new_slides) <> 'array' or jsonb_array_length(new_slides) > 20
    or exists (
      select 1 from jsonb_array_elements(new_slides) s
      where jsonb_typeof(s) <> 'object'
        or (s ? 'headline' and (jsonb_typeof(s -> 'headline') <> 'string' or char_length(s ->> 'headline') > 300))
        or (s ? 'body' and (jsonb_typeof(s -> 'body') <> 'string' or char_length(s ->> 'body') > 1000))
        or exists (select 1 from jsonb_object_keys(s) k where k not in ('headline', 'body'))
    ) then
    raise exception 'invalid_post' using errcode = '22023';
  end if;

  -- The graphic follows the person's words: the AI's words for the graphic
  -- give way where the copy they came from changed (the headline, the button,
  -- and the subline and badge, which come from the caption). Typed text in
  -- the editor still wins over both.
  update public.post_variants p set
    headline = coalesce(new_headline, ''), caption = coalesce(new_caption, ''), cta = coalesce(new_cta, ''),
    link = clean_link, hashtags = coalesce(new_hashtags, '{}'), slides = new_slides,
    image_text = p.image_text
      - (case when p.headline is distinct from coalesce(new_headline, '') then array['headline'] else array[]::text[] end)
      - (case when p.cta is distinct from coalesce(new_cta, '') then array['cta'] else array[]::text[] end)
      - (case when p.caption is distinct from coalesce(new_caption, '') then array['subline', 'badge'] else array[]::text[] end),
    -- The description of the graphic was written for the old words.
    alt_text = case
      when p.headline is distinct from coalesce(new_headline, '') or p.caption is distinct from coalesce(new_caption, '')
        or p.cta is distinct from coalesce(new_cta, '') or p.slides is distinct from new_slides
      then null else p.alt_text end,
    shortened = true, checked_at = null, updated_at = now()
  where p.id = post;
  -- Claims and limits found in the old copy are found again, or not, in the new.
  delete from public.flags f
  where f.post_variant_id = post and f.status = 'open'
    and (f.kind = 'over_limit' or (f.kind = 'unverified_claim' and coalesce(f.detail ->> 'kind', '') <> 'statement'));
  perform private.enqueue_job(row.workspace_id, 'check_post',
    jsonb_build_object('post_id', post, 'campaign_id', row.campaign_id), 'check_post:' || post::text);
  if exists (select 1 from public.campaigns c where c.id = row.campaign_id and c.status = 'ready') then
    perform private.enqueue_job(row.workspace_id, 'verify_claims',
      jsonb_build_object('campaign_id', row.campaign_id, 'language', row.language),
      'verify_claims:' || row.campaign_id::text || ':' || row.language);
  end if;
end;
$$;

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
  background text;
  next_revision int;
begin
  select * into target from public.post_variants p where p.id = post;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- Busy too while the AI pipeline is still on it (designing, reviewing, polishing).
  if target.busy or target.review_state not in ('passed', 'attention') then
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
  -- So must a generated background the art director chose, kept or new on the same terms.
  background := design -> 'art' ->> 'background';
  if (design ? 'art' and jsonb_typeof(design -> 'art') <> 'object')
    or (background is not null and background is distinct from current.scene -> 'art' ->> 'background' and not exists (
      select 1 from public.assets a where a.id::text = background and a.workspace_id = target.workspace_id
    )) then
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

  -- The description of the graphic was written for the old one.
  if current.id is null or current.scene is distinct from design then
    update public.post_variants p set alt_text = null where p.id = post and p.alt_text is not null;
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

create or replace function public.rewrite_post(post uuid, instruction text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- The AI pipeline rewrites what its review finds; a person waits until it is done.
  if row.review_state not in ('passed', 'attention') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  if char_length(coalesce(instruction, '')) > 300 then
    raise exception 'invalid_instruction' using errcode = '22023';
  end if;
  perform private.take_rate_limit('regenerate', 60, interval '1 hour');
  update public.post_variants p set busy = true where p.id = post;
  perform private.enqueue_job(row.workspace_id, 'rewrite_post',
    jsonb_build_object('post_id', post, 'campaign_id', row.campaign_id, 'instruction', coalesce(btrim(instruction), '')),
    'rewrite_post:' || post::text);
end;
$$;

-------------------------------------------------------------------------------
-- The approved version keeps the description of its graphic
-------------------------------------------------------------------------------

create or replace function private.post_snapshot(post public.post_variants)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with design as (
    select d.scene from public.designs d where d.post_variant_id = post.id
  ),
  kit as (
    select k.colors, k.fonts, k.logo_source_id, k.colors_saved from public.brand_kits k where k.workspace_id = post.workspace_id
  ),
  logo as (
    select a.bucket, a.storage_path from public.assets a, kit
    where a.source_id = kit.logo_source_id and a.kind = 'image' and a.bucket = 'sources'
    limit 1
  ),
  photo_ids as (
    select post.asset_id as id
    union
    select (d.scene ->> 'photo')::uuid from design d where d.scene ->> 'photo' ~ '^[0-9a-f-]{36}$'
    union
    -- A generated background is drawn like a photo.
    select (d.scene -> 'art' ->> 'background')::uuid from design d where d.scene -> 'art' ->> 'background' ~ '^[0-9a-f-]{36}$'
  ),
  photos as (
    select coalesce(jsonb_object_agg(a.id::text, jsonb_build_object('bucket', a.bucket, 'path', a.storage_path, 'focus', a.tags -> 'focus')), '{}'::jsonb) as value
    from public.assets a join photo_ids p on p.id = a.id
    where a.workspace_id = post.workspace_id
  ),
  fact_ids as (
    select distinct (c ->> 'factId') as id
    from jsonb_array_elements(post.claims) c
    where c ->> 'factId' ~ '^[0-9a-f-]{36}$'
  ),
  facts as (
    select coalesce(jsonb_object_agg(f.id::text, jsonb_build_object('attribute', f.attribute, 'status', f.status)), '{}'::jsonb) as value
    from public.facts f join fact_ids i on i.id::uuid = f.id
    where f.workspace_id = post.workspace_id
  )
  select jsonb_build_object(
    'post', jsonb_build_object(
      'id', post.id, 'campaign_id', post.campaign_id, 'channel', post.channel, 'language', post.language,
      'format', post.format, 'headline', post.headline, 'caption', post.caption, 'cta', post.cta,
      'link', post.link, 'hashtags', to_jsonb(post.hashtags), 'slides', post.slides, 'claims', post.claims,
      'asset_id', post.asset_id, 'template_key', post.template_key,
      'image_text', post.image_text,
      -- The review's description of the graphic: published with the first image.
      'alt_text', post.alt_text
    ),
    'design', coalesce((select scene from design), 'null'::jsonb),
    'brand', jsonb_build_object(
      'colors', (select colors from kit),
      'fonts', (select fonts from kit),
      -- Without a saved kit, graphics take their colours from the palette
      -- read off the business's style references; freezing it here keeps
      -- the approved images in the colours the reviewer saw.
      'palette', (select s.visual from public.style_profiles s where s.workspace_id = post.workspace_id),
      -- Until an owner saves the colours, graphics use the AI's reading of
      -- the brand; freezing both keeps exports in the look the reviewer saw.
      'colors_saved', coalesce((select colors_saved from kit), false),
      'suggestion', (select b.suggestion from public.brand_suggestions b where b.workspace_id = post.workspace_id),
      'logo', (select jsonb_build_object('bucket', bucket, 'path', storage_path) from logo)
    ),
    'photos', (select value from photos),
    'facts', (select value from facts)
  );
$$;

-------------------------------------------------------------------------------
-- Previews
-------------------------------------------------------------------------------

create or replace function public.claim_preview(post uuid)
returns table (token uuid, revision int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
  fresh uuid := gen_random_uuid();
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  -- Previews a workspace keeps at a time: the review deletes its own, and
  -- what a closed page left goes after a day. Past this, drawing waits.
  if (
    select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o
    where o.bucket_id = 'previews' and o.name like row.workspace_id::text || '/%'
  ) > 104857600 then
    return;
  end if;
  -- Drawn only once its words are final: checked, and not being rewritten
  -- (the automatic shortening runs beside the design).
  update public.post_variants p
  set preview_token = fresh, preview_claimed_until = now() + interval '45 seconds'
  where p.id = post
    and p.review_state = 'awaiting_preview'
    and p.checked_at is not null
    and not p.busy
    and (p.preview_claimed_until is null or p.preview_claimed_until < now());
  if not found then
    return;
  end if;
  -- Only a claim handed out counts, so pages that find a post taken are never held back.
  perform private.take_rate_limit('claim_preview', 200, interval '1 hour');
  return query select fresh, coalesce((select d.revision from public.designs d where d.post_variant_id = post), 0);
end;
$$;

create or replace function public.submit_previews(post uuid, preview uuid, image_ratios text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
  wanted int := cardinality(coalesce(image_ratios, '{}'));
  found_count int;
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.review_state <> 'awaiting_preview' or row.preview_token is distinct from preview
    or row.busy or row.checked_at is null then
    raise exception 'preview_stale' using errcode = '22023';
  end if;
  if wanted not between 1 and 40
    or exists (select 1 from unnest(image_ratios) r where r not in ('1:1', '4:5', '1.91:1', '9:16')) then
    raise exception 'invalid_preview' using errcode = '22023';
  end if;
  select count(*) into found_count
  from storage.objects o
  where o.bucket_id = 'previews'
    and o.name like row.workspace_id::text || '/' || row.id::text || '/' || preview::text || '/%';
  if found_count = 0 then
    raise exception 'preview_missing' using errcode = '22023';
  end if;
  update public.post_variants p
  set review_state = 'reviewing', preview_claimed_until = null
  where p.id = post;
  perform private.enqueue_job(
    row.workspace_id,
    'review_post',
    jsonb_build_object('post_id', row.id, 'campaign_id', row.campaign_id, 'preview', preview, 'ratios', to_jsonb(image_ratios)),
    'review_post:' || row.id::text
  );
end;
$$;

