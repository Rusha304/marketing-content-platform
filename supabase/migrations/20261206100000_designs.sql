-- M5: every post has an editable graphic.
--
-- `scene` holds the design document (lib/design/document.ts): the template,
-- text typed into the graphic, a chosen photo and per-frame edits. The scene
-- that is drawn is built in the browser from it, the post's copy and the
-- brand kit, so the graphic follows the post until someone changes it.

create function private.template_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['photo-overlay', 'split', 'announcement', 'offer-badge', 'quote', 'carousel'];
$$;

create table public.designs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  post_variant_id uuid not null,
  template_key text not null check (template_key = any (private.template_keys())),
  scene jsonb not null check (jsonb_typeof(scene) = 'object' and octet_length(scene::text) <= 64000),
  -- Counts saves, so a save made from an older copy of the design is refused
  -- rather than silently undoing someone else's.
  revision int not null default 1,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_variant_id),
  foreign key (workspace_id, post_variant_id) references public.post_variants (workspace_id, id) on delete cascade
);

create index designs_workspace_idx on public.designs (workspace_id);

alter table public.designs enable row level security;

create policy designs_select on public.designs for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.designs to authenticated;
grant select, insert, update, delete on public.designs to service_role;

-- A post's template as the design starts with it: what the model chose when
-- it is a known one, else the carousel set for carousels and an announcement
-- for the rest.
create function private.starting_template(post public.post_variants)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when post.template_key = any (private.template_keys()) then post.template_key
    when post.format = 'carousel' then 'carousel'
    else 'announcement'
  end;
$$;

-- Every post gets its design as it is written, whichever way it is written
-- (a draft, another language, or Retry writing it again).
create function private.create_post_design()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  template text := private.starting_template(new);
begin
  insert into public.designs (workspace_id, post_variant_id, template_key, scene)
  values (new.workspace_id, new.id, template,
    jsonb_build_object('version', 1, 'template', template, 'text', '{}'::jsonb, 'frames', '{}'::jsonb))
  on conflict (post_variant_id) do nothing;
  return new;
end;
$$;

create trigger post_variants_design after insert on public.post_variants
  for each row execute function private.create_post_design();

-- Posts written before this migration get theirs too.
insert into public.designs (workspace_id, post_variant_id, template_key, scene)
select p.workspace_id, p.id, private.starting_template(p),
  jsonb_build_object('version', 1, 'template', private.starting_template(p), 'text', '{}'::jsonb, 'frames', '{}'::jsonb)
from public.post_variants p
on conflict (post_variant_id) do nothing;

-- Saves a post's design for an owner or editor while the post can still be
-- changed. The app validates the document in full; this checks what a direct
-- call could abuse: its size and shape, the template, the length of typed
-- text, a photo from another workspace, and saving over a newer revision.
-- Text typed into the graphic is checked like the post's copy, so the post
-- is checked again when it changes. Returns the new revision.
create function public.save_design(post uuid, design jsonb, base_revision int)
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

  photo := design ->> 'photo';
  if photo is not null and not exists (
    select 1 from public.assets a where a.id::text = photo and a.workspace_id = target.workspace_id
  ) then
    raise exception 'invalid_design' using errcode = '22023';
  end if;

  select * into current from public.designs d where d.post_variant_id = post for update;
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
    update public.post_variants p set checked_at = null where p.id = post;
    perform private.enqueue_job(target.workspace_id, 'check_post',
      jsonb_build_object('post_id', post, 'campaign_id', target.campaign_id), 'check_post:' || post::text);
  end if;
  return next_revision;
end;
$$;

revoke execute on function public.save_design(uuid, jsonb, int) from public, anon;
grant execute on function public.save_design(uuid, jsonb, int) to authenticated;
