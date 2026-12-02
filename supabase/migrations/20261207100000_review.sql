-- M6: review and approval.
--
-- A post moves draft -> in_review -> approved, or in_review ->
-- changes_requested -> in_review, through transition_post, which checks the
-- caller's role, that the move is allowed, that the copy has been checked and
-- that no flag is open before approval. In a workspace with more than one
-- member, nobody approves a post they submitted; a workspace's only member,
-- its owner, approves directly. Approval writes an immutable snapshot of the
-- copy, the design and the brand look (post_versions) with a content hash;
-- the approver's browser then exports the images into the public renders
-- bucket and records them (rendered_assets). Publishing uses the snapshot.

alter table public.post_variants
  add column submitted_by uuid references auth.users (id) on delete set null,
  add column submitted_at timestamptz,
  add column approved_by uuid references auth.users (id) on delete set null,
  add column approved_at timestamptz;

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------

create table public.post_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  post_variant_id uuid not null,
  version int not null check (version > 0),
  snapshot jsonb not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (post_variant_id, version),
  unique (workspace_id, id),
  foreign key (workspace_id, post_variant_id) references public.post_variants (workspace_id, id) on delete cascade
);

alter table public.post_variants
  add constraint post_variants_approved_version_fkey
  foreign key (approved_version_id) references public.post_versions (id) on delete set null;

create table public.rendered_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  post_version_id uuid not null,
  channel public.channel not null,
  slide_index int not null check (slide_index between 0 and 99),
  ratio text not null check (ratio in ('1:1', '4:5', '1.91:1', '9:16')),
  width int not null check (width > 0),
  height int not null check (height > 0),
  storage_path text not null unique,
  created_at timestamptz not null default now(),
  unique (post_version_id, slide_index, ratio),
  foreign key (workspace_id, post_version_id) references public.post_versions (workspace_id, id) on delete cascade
);

create table public.review_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  post_variant_id uuid not null,
  author_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  resolved boolean not null default false,
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, post_variant_id) references public.post_variants (workspace_id, id) on delete cascade
);

create index review_comments_post_idx on public.review_comments (post_variant_id, created_at);

create type public.notification_kind as enum ('review_requested', 'changes_requested', 'approved', 'comment');

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.notification_kind not null,
  post_variant_id uuid,
  campaign_id uuid,
  actor_id uuid references auth.users (id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, post_variant_id) references public.post_variants (workspace_id, id) on delete cascade
);

create index notifications_user_idx on public.notifications (user_id, workspace_id, created_at desc);

alter table public.post_versions enable row level security;
alter table public.rendered_assets enable row level security;
alter table public.review_comments enable row level security;
alter table public.notifications enable row level security;

create policy post_versions_select on public.post_versions for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy rendered_assets_select on public.rendered_assets for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy review_comments_select on public.review_comments for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
-- Each person sees only their own notifications, and only while a member.
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and workspace_id in (select private.my_workspace_ids()));

grant select on public.post_versions, public.rendered_assets, public.review_comments, public.notifications to authenticated;
grant select, insert, update, delete on public.post_versions, public.rendered_assets, public.review_comments, public.notifications
  to service_role;

-------------------------------------------------------------------------------
-- Helpers
-------------------------------------------------------------------------------

create function private.member_count(ws uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.workspace_members m where m.workspace_id = ws;
$$;

-- Notifies each of `recipients` (members of the workspace, never the actor).
create function private.notify(post public.post_variants, recipients uuid[], what public.notification_kind, actor uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (workspace_id, user_id, kind, post_variant_id, campaign_id, actor_id)
  select post.workspace_id, m.user_id, what, post.id, post.campaign_id, actor
  from public.workspace_members m
  where m.workspace_id = post.workspace_id
    and m.user_id = any (recipients)
    and m.user_id is distinct from actor;
$$;

-- Owners and reviewers: who can approve.
create function private.approvers(ws uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.user_id), '{}')
  from public.workspace_members m
  where m.workspace_id = ws and m.role in ('owner', 'reviewer');
$$;

-- The pixel size of each export ratio (lib/channels/specs.ts IMAGE_SIZES).
create function private.render_size(ratio text)
returns int[]
language sql
immutable
set search_path = ''
as $$
  select case ratio
    when '1:1' then array[1080, 1080]
    when '4:5' then array[1080, 1350]
    when '1.91:1' then array[1200, 628]
    when '9:16' then array[1080, 1920]
  end;
$$;

-- Everything publishing needs, frozen at approval: the copy, the design, the
-- brand look and where its photos and logo are stored.
create function private.post_snapshot(post public.post_variants)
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
    select k.colors, k.fonts, k.logo_source_id from public.brand_kits k where k.workspace_id = post.workspace_id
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
  ),
  photos as (
    select coalesce(jsonb_object_agg(a.id::text, jsonb_build_object('bucket', a.bucket, 'path', a.storage_path)), '{}'::jsonb) as value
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
      'asset_id', post.asset_id, 'template_key', post.template_key
    ),
    'design', coalesce((select scene from design), 'null'::jsonb),
    'brand', jsonb_build_object(
      'colors', (select colors from kit),
      'fonts', (select fonts from kit),
      'logo', (select jsonb_build_object('bucket', bucket, 'path', storage_path) from logo)
    ),
    'photos', (select value from photos),
    'facts', (select value from facts)
  );
$$;

revoke execute on function private.member_count(uuid) from public;
revoke execute on function private.notify(public.post_variants, uuid[], public.notification_kind, uuid) from public;
revoke execute on function private.approvers(uuid) from public;
revoke execute on function private.post_snapshot(public.post_variants) from public;

-------------------------------------------------------------------------------
-- Moving a post through review
-------------------------------------------------------------------------------

-- Returns the new version's id when the post was approved, else null.
create function public.transition_post(post uuid, to_status public.post_status)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  caller_role public.workspace_role;
  solo boolean;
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
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    if row.busy then
      raise exception 'post_busy' using errcode = '22023';
    end if;
    if row.checked_at is null then
      raise exception 'not_checked' using errcode = '22023';
    end if;
    update public.post_variants p
    set status = 'in_review', submitted_by = uid, submitted_at = now(), updated_at = now()
    where p.id = post;
    perform private.notify(row, private.approvers(row.workspace_id), 'review_requested', uid);
    return null;
  end if;

  if to_status = 'changes_requested' then
    if row.status <> 'in_review' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'reviewer') then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    update public.post_variants p set status = 'changes_requested', reviewer_id = uid, updated_at = now() where p.id = post;
    perform private.notify(row, array[row.submitted_by], 'changes_requested', uid);
    return null;
  end if;

  if to_status = 'draft' then
    -- Taking a submission back.
    if row.status <> 'in_review' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'editor') then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    update public.post_variants p set status = 'draft', updated_at = now() where p.id = post;
    return null;
  end if;

  if to_status = 'approved' then
    if solo then
      -- The workspace's only member approves their own post, from any stage of review.
      if caller_role <> 'owner' then
        raise exception 'not_allowed' using errcode = '42501';
      end if;
      if row.status not in ('draft', 'in_review', 'changes_requested') then
        raise exception 'invalid_transition' using errcode = '22023';
      end if;
    else
      if row.status <> 'in_review' then
        raise exception 'invalid_transition' using errcode = '22023';
      end if;
      if caller_role not in ('owner', 'reviewer') then
        raise exception 'not_allowed' using errcode = '42501';
      end if;
      if row.submitted_by = uid then
        raise exception 'own_post' using errcode = '42501';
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
    perform private.audit(row.workspace_id, uid, 'post.approved', 'post_variant', post,
      jsonb_build_object('version', next_version, 'version_id', version_id));
    perform private.notify(row, array[row.submitted_by], 'approved', uid);
    return version_id;
  end if;

  raise exception 'invalid_transition' using errcode = '22023';
end;
$$;

-- Opens an approved post for changes again. It goes back to draft; its
-- approved version stays on record, and the next approval makes a new one.
-- Publishing (M7) cancels anything scheduled from the old version here too.
create function public.reopen_post(post uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
begin
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('approved', 'scheduled', 'failed') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  update public.post_variants p set status = 'draft', updated_at = now() where p.id = post;
  perform private.audit(row.workspace_id, uid, 'post.reopened', 'post_variant', post,
    jsonb_build_object('from', row.status, 'version_id', row.approved_version_id));
end;
$$;

-------------------------------------------------------------------------------
-- Editing copy
-------------------------------------------------------------------------------

-- A person's edit of the copy. It is checked again like any change: the
-- deterministic check at once and, on a ready campaign, the statement check.
-- A person's edit is never shortened automatically; a post too long is flagged.
create function public.edit_post(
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
  if row.busy then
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

  update public.post_variants p set
    headline = coalesce(new_headline, ''), caption = coalesce(new_caption, ''), cta = coalesce(new_cta, ''),
    link = clean_link, hashtags = coalesce(new_hashtags, '{}'), slides = new_slides,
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

-------------------------------------------------------------------------------
-- Comments and notifications
-------------------------------------------------------------------------------

-- Any member comments. Whoever submitted the post and everyone who has
-- commented on it hears about it.
create function public.add_review_comment(post uuid, comment_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  new_id uuid;
begin
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(comment_body, ''))) not between 1 and 2000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;
  insert into public.review_comments (workspace_id, post_variant_id, author_id, body)
  values (row.workspace_id, post, uid, btrim(comment_body))
  returning id into new_id;
  perform private.notify(row,
    array_append(coalesce((select array_agg(distinct c.author_id) from public.review_comments c
      where c.post_variant_id = post and c.author_id is not null), '{}'), row.submitted_by),
    'comment', uid);
  return new_id;
end;
$$;

-- The comment's author, or an owner or editor, marks it resolved (or open again).
create function public.resolve_review_comment(comment uuid, done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.review_comments;
begin
  select * into row from public.review_comments c where c.id = comment;
  if row.id is null or not (
    (row.author_id = uid and private.is_member(row.workspace_id))
    or private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[])
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.review_comments c
  set resolved = done, resolved_by = case when done then uid end, resolved_at = case when done then now() end
  where c.id = comment;
end;
$$;

-- Marks the caller's notifications in a workspace read: the given ones, or all.
create function public.mark_notifications_read(ws uuid, ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications n set read_at = now()
  where n.user_id = (select auth.uid()) and n.workspace_id = ws and n.read_at is null
    and (ids is null or n.id = any (ids));
$$;

-- Email addresses of members of a workspace the caller belongs to, for
-- notification emails sent by the server after a review step.
create function public.member_emails(ws uuid, users uuid[])
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email::text
  from public.workspace_members m join auth.users u on u.id = m.user_id
  where m.workspace_id = ws and m.user_id = any (users) and private.is_member(ws);
$$;

-------------------------------------------------------------------------------
-- Exported images
-------------------------------------------------------------------------------

-- Who may put an approved version's images in the renders bucket, at the
-- path its record will have: <workspace>/<version>/<slide>-<ratio>.jpg, for
-- the version that is the post's current approved one.
create function private.may_upload_render(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.post_versions v
    join public.post_variants p on p.id = v.post_variant_id
    where p.approved_version_id = v.id
      -- Not once the post is open for changes again: its next approval makes a new version.
      and p.status not in ('draft', 'in_review', 'changes_requested')
      and v.workspace_id in (
        select private.my_workspace_ids_with_role(array['owner', 'editor', 'reviewer']::public.workspace_role[])
      )
      and object_name ~ ('^' || v.workspace_id::text || '/' || v.id::text || '/[0-9]{1,2}-(1x1|4x5|1\.91x1|9x16)\.jpg$')
  );
$$;

revoke execute on function private.may_upload_render(text) from public;
grant execute on function private.may_upload_render(text) to authenticated;

create policy "approvers add rendered images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'renders' and private.may_upload_render(name));

-- Records an exported image once it is in the bucket.
create function public.record_render(rendered_version uuid, slide_number int, image_ratio text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_versions;
  post public.post_variants;
  path text;
  size int[] := private.render_size(image_ratio);
begin
  perform private.current_user_id();
  select * into row from public.post_versions v where v.id = rendered_version;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor', 'reviewer']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into post from public.post_variants p where p.id = row.post_variant_id;
  if size is null or slide_number not between 0 and 99 then
    raise exception 'invalid_render' using errcode = '22023';
  end if;
  path := row.workspace_id::text || '/' || row.id::text || '/' || slide_number || '-' || replace(image_ratio, ':', 'x') || '.jpg';
  if not exists (select 1 from storage.objects o where o.bucket_id = 'renders' and o.name = path) then
    raise exception 'render_missing' using errcode = '22023';
  end if;
  insert into public.rendered_assets (workspace_id, post_version_id, channel, slide_index, ratio, width, height, storage_path)
  values (row.workspace_id, row.id, post.channel, slide_number, image_ratio, size[1], size[2], path)
  on conflict do nothing;
end;
$$;

revoke execute on function public.transition_post(uuid, public.post_status) from public, anon;
revoke execute on function public.reopen_post(uuid) from public, anon;
revoke execute on function public.edit_post(uuid, text, text, text, text, text[], jsonb) from public, anon;
revoke execute on function public.add_review_comment(uuid, text) from public, anon;
revoke execute on function public.resolve_review_comment(uuid, boolean) from public, anon;
revoke execute on function public.mark_notifications_read(uuid, uuid[]) from public, anon;
revoke execute on function public.member_emails(uuid, uuid[]) from public, anon;
revoke execute on function public.record_render(uuid, int, text) from public, anon;
grant execute on function public.transition_post(uuid, public.post_status) to authenticated;
grant execute on function public.reopen_post(uuid) to authenticated;
grant execute on function public.edit_post(uuid, text, text, text, text, text[], jsonb) to authenticated;
grant execute on function public.add_review_comment(uuid, text) to authenticated;
grant execute on function public.resolve_review_comment(uuid, boolean) to authenticated;
grant execute on function public.mark_notifications_read(uuid, uuid[]) to authenticated;
grant execute on function public.member_emails(uuid, uuid[]) to authenticated;
grant execute on function public.record_render(uuid, int, text) to authenticated;
