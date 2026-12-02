-- M3: the brand kit (logo, colours, fonts, voice notes) and the asset library
-- (editable descriptions and search).

-------------------------------------------------------------------------------
-- Brand kit
-------------------------------------------------------------------------------

-- Lets the brand kit point at a source in its own workspace only.
alter table public.sources add constraint sources_workspace_id_id_key unique (workspace_id, id);

-- Must match lib/design/fonts.ts; a test checks.
create function private.brand_heading_fonts()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['noto-sans-kr', 'ibm-plex-sans-kr', 'nanum-myeongjo', 'gowun-dodum', 'black-han-sans'] $$;

-- Display faces are for headings only.
create function private.brand_body_fonts()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['noto-sans-kr', 'ibm-plex-sans-kr', 'nanum-myeongjo', 'gowun-dodum'] $$;

-- Exactly the five named colours, each a #rrggbb value.
create function private.valid_brand_colors(colors jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(colors) = 'object'
    and (select count(*) from jsonb_object_keys(colors)) = 5
    and colors ?& array['primary', 'secondary', 'accent', 'background', 'text']
    and coalesce((
      select bool_and(jsonb_typeof(value) = 'string' and value #>> '{}' ~ '^#[0-9a-f]{6}$')
      from jsonb_each(colors)
    ), false);
$$;

create function private.valid_brand_fonts(fonts jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(fonts) = 'object'
    and (select count(*) from jsonb_object_keys(fonts)) = 2
    and coalesce(fonts ->> 'heading' = any (private.brand_heading_fonts()), false)
    and coalesce(fonts ->> 'body' = any (private.brand_body_fonts()), false);
$$;

create table public.brand_kits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  -- An uploaded image in the library. The logo is that source's image once
  -- it is ready; until then, or if it fails, the kit has no logo to show.
  logo_source_id uuid,
  colors jsonb not null constraint brand_kits_colors_check check (private.valid_brand_colors(colors)),
  fonts jsonb not null constraint brand_kits_fonts_check check (private.valid_brand_fonts(fonts)),
  voice_notes text not null default '' check (char_length(voice_notes) <= 2000),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint brand_kits_logo_fkey foreign key (workspace_id, logo_source_id)
    references public.sources (workspace_id, id) on delete set null (logo_source_id)
);

-- The logo must be an uploaded image (its type is checked again from the
-- stored bytes before the image is used). It runs as the caller, so it sees
-- only sources the caller may see: someone outside the workspace gets the same
-- answer whatever the id, and learns nothing about that workspace's files.
create function private.check_brand_logo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.logo_source_id is not null and not exists (
    select 1 from public.sources s
    where s.id = new.logo_source_id
      and s.workspace_id = new.workspace_id
      and s.kind = 'file'
      and s.mime in ('image/png', 'image/jpeg', 'image/webp')
  ) then
    raise exception 'logo_not_image' using errcode = '22023';
  end if;
  return new;
end;
$$;

create function private.touch_brand_kit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end;
$$;

-- Changes to the kit are recorded, naming the parts that changed.
create function private.audit_brand_kit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed text[] := array[]::text[];
begin
  if tg_op = 'INSERT' or new.logo_source_id is distinct from old.logo_source_id then
    changed := array_append(changed, 'logo');
  end if;
  if tg_op = 'INSERT' or new.colors is distinct from old.colors then
    changed := array_append(changed, 'colors');
  end if;
  if tg_op = 'INSERT' or new.fonts is distinct from old.fonts then
    changed := array_append(changed, 'fonts');
  end if;
  if tg_op = 'INSERT' or new.voice_notes is distinct from old.voice_notes then
    changed := array_append(changed, 'voice_notes');
  end if;
  if cardinality(changed) > 0 then
    perform private.audit(new.workspace_id, (select auth.uid()), 'brand_kit.updated', 'brand_kit', new.id,
      jsonb_build_object('changed', to_jsonb(changed)));
  end if;
  return null;
end;
$$;

revoke execute on function private.brand_heading_fonts() from public;
revoke execute on function private.brand_body_fonts() from public;
revoke execute on function private.valid_brand_colors(jsonb) from public;
revoke execute on function private.valid_brand_fonts(jsonb) from public;
revoke execute on function private.check_brand_logo() from public;
revoke execute on function private.touch_brand_kit() from public;
revoke execute on function private.audit_brand_kit() from public;
-- Check constraints run as the writing role.
grant execute on function private.brand_heading_fonts() to authenticated, service_role;
grant execute on function private.brand_body_fonts() to authenticated, service_role;
grant execute on function private.valid_brand_colors(jsonb) to authenticated, service_role;
grant execute on function private.valid_brand_fonts(jsonb) to authenticated, service_role;

-- The type checked above is the one the browser declared. Once the job runner
-- has read the stored bytes, a file that is not an image stops being the logo.
create function private.release_non_image_logo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.mime is distinct from old.mime and new.mime not in ('image/png', 'image/jpeg', 'image/webp') then
    update public.brand_kits set logo_source_id = null where logo_source_id = new.id;
  end if;
  return null;
end;
$$;

revoke execute on function private.release_non_image_logo() from public;

create trigger sources_release_non_image_logo after update of mime on public.sources
  for each row execute function private.release_non_image_logo();

create trigger brand_kits_check_logo before insert or update of logo_source_id on public.brand_kits
  for each row execute function private.check_brand_logo();
create trigger brand_kits_touch before insert or update on public.brand_kits
  for each row execute function private.touch_brand_kit();
create trigger brand_kits_audit after insert or update on public.brand_kits
  for each row execute function private.audit_brand_kit();

alter table public.brand_kits enable row level security;

-- Every member sees the kit; only owners change it.
create policy brand_kits_select on public.brand_kits for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy brand_kits_insert on public.brand_kits for insert to authenticated
  with check (workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])));
create policy brand_kits_update on public.brand_kits for update to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])))
  with check (workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])));
grant select on public.brand_kits to authenticated;
grant insert (workspace_id, logo_source_id, colors, fonts, voice_notes) on public.brand_kits to authenticated;
grant update (logo_source_id, colors, fonts, voice_notes) on public.brand_kits to authenticated;
-- The job runner reads the kit when it drafts and designs posts.
grant select, insert, update, delete on public.brand_kits to service_role;

-- Saves the colours, fonts and voice notes, creating the kit on first save.
-- Runs as the caller, so the policies above decide who may.
create function public.save_brand_kit(ws uuid, kit_colors jsonb, kit_fonts jsonb, kit_voice_notes text)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.brand_kits (workspace_id, colors, fonts, voice_notes)
  values (ws, kit_colors, kit_fonts, coalesce(kit_voice_notes, ''))
  on conflict (workspace_id) do update
    set colors = excluded.colors, fonts = excluded.fonts, voice_notes = excluded.voice_notes;
$$;

-- Sets or clears the logo. A kit saved for the first time this way gets the
-- colours and fonts the caller passes as its defaults.
create function public.set_brand_logo(ws uuid, logo uuid, default_colors jsonb, default_fonts jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.brand_kits (workspace_id, logo_source_id, colors, fonts)
  values (ws, logo, default_colors, default_fonts)
  on conflict (workspace_id) do update set logo_source_id = excluded.logo_source_id;
$$;

revoke execute on function public.save_brand_kit(uuid, jsonb, jsonb, text) from public, anon;
revoke execute on function public.set_brand_logo(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_brand_kit(uuid, jsonb, jsonb, text) to authenticated;
grant execute on function public.set_brand_logo(uuid, uuid, jsonb, jsonb) to authenticated;

-- Only an owner may delete the source that is the brand logo, since that
-- changes the kit.
drop policy sources_delete on public.sources;
create policy sources_delete on public.sources for delete to authenticated
  using (
    workspace_id in (select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[]))
    and (
      workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[]))
      or not exists (select 1 from public.brand_kits k where k.logo_source_id = sources.id)
    )
  );

-------------------------------------------------------------------------------
-- Asset library
-------------------------------------------------------------------------------

alter table public.assets
  add column description_edited boolean not null default false,
  add constraint assets_description_length check (description is null or char_length(description) <= 1000);

-- A description someone wrote is never replaced by the job runner (a re-run
-- of the same file, say); the model's is replaced freely.
create function private.keep_edited_description()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    if new.description is distinct from old.description then
      -- Clearing it hands the description back to the model.
      new.description_edited := new.description is not null;
    end if;
  elsif old.description_edited then
    new.description := old.description;
    new.description_edited := true;
  end if;
  return new;
end;
$$;

revoke execute on function private.keep_edited_description() from public;

create trigger assets_keep_edited_description before update on public.assets
  for each row execute function private.keep_edited_description();

create policy assets_update on public.assets for update to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[])))
  with check (workspace_id in (select private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[])));
grant update (description) on public.assets to authenticated;

-- What the asset library searches: the description, and the name or address
-- of the source the asset came from. The query is plain text, never a pattern.
create function private.asset_matches(description text, title text, url text, query text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(btrim(query), '') = ''
    or strpos(
      lower(coalesce(description, '') || ' ' || coalesce(title, '') || ' ' || coalesce(url, '')),
      lower(btrim(query))
    ) > 0;
$$;

revoke execute on function private.asset_matches(text, text, text, text) from public;
grant execute on function private.asset_matches(text, text, text, text) to authenticated;

-- One page of a workspace's assets, newest first. Runs as the caller, so
-- row-level security decides what is visible.
create function public.search_assets(
  ws uuid, query text default '', only_kind public.asset_kind default null,
  page_size int default 24, page_offset int default 0
)
returns table (
  id uuid, source_id uuid, bucket text, storage_path text, kind public.asset_kind, mime text,
  width int, height int, description text, description_edited boolean, created_at timestamptz,
  source_title text, source_url text, source_status public.source_status
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.source_id, a.bucket, a.storage_path, a.kind, a.mime, a.width, a.height,
    a.description, a.description_edited, a.created_at, s.title, s.url, s.status
  from public.assets a
  left join public.sources s on s.id = a.source_id
  where a.workspace_id = ws
    and (only_kind is null or a.kind = only_kind)
    and private.asset_matches(a.description, s.title, s.url, query)
  order by a.created_at desc, a.id
  limit greatest(1, least(page_size, 100))
  offset greatest(page_offset, 0);
$$;

create function public.count_assets(ws uuid, query text default '', only_kind public.asset_kind default null)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)
  from public.assets a
  left join public.sources s on s.id = a.source_id
  where a.workspace_id = ws
    and (only_kind is null or a.kind = only_kind)
    and private.asset_matches(a.description, s.title, s.url, query);
$$;

revoke execute on function public.search_assets(uuid, text, public.asset_kind, int, int) from public, anon;
revoke execute on function public.count_assets(uuid, text, public.asset_kind) from public, anon;
grant execute on function public.search_assets(uuid, text, public.asset_kind, int, int) to authenticated;
grant execute on function public.count_assets(uuid, text, public.asset_kind) to authenticated;
