-- File storage. Every object path starts with the workspace id. People may
-- only upload to paths the database prepared for a source that is still
-- uploading, and the job runner checks the bytes before anything uses them.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('sources', 'sources', false, 52428800, array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png', 'image/jpeg', 'image/webp',
    'video/mp4', 'video/quicktime'
  ]),
  ('assets', 'assets', false, 10485760, array['image/png', 'image/jpeg', 'image/webp']),
  -- Public because social networks fetch published images from a URL.
  ('renders', 'renders', true, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- The workspace id at the start of an object path, as text.
create function private.object_workspace(object_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select (storage.foldername(object_name))[1];
$$;

-- True when `object_name` is where an uploading source in a workspace the
-- caller edits expects its file (sources bucket) or its video keyframes
-- (assets bucket).
create function private.may_upload(bucket text, object_name text)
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
          and object_name ~ ('^' || s.workspace_id::text || '/' || s.id::text || '/frame-[0-9]\.webp$')
        )
      )
  );
$$;

revoke execute on function private.object_workspace(text) from public;
revoke execute on function private.may_upload(text, text) from public;
grant execute on function private.object_workspace(text) to authenticated;
grant execute on function private.may_upload(text, text) to authenticated;

create policy "members read their workspace's files"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('sources', 'assets', 'renders')
    and private.object_workspace(name) in (select ws::text from private.my_workspace_ids() ws)
  );

create policy "editors upload prepared files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id in ('sources', 'assets')
    and private.may_upload(bucket_id, name)
  );

create policy "editors delete their workspace's files"
  on storage.objects for delete to authenticated
  using (
    bucket_id in ('sources', 'assets')
    and private.object_workspace(name) in (
      select ws::text from private.my_workspace_ids_with_role(array['owner', 'editor']::public.workspace_role[]) ws
    )
  );
