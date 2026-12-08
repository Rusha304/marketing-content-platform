-- Applies the label the AI suggested for an upload: the source is read again
-- under its new label. Facts read from it as a fact source go (a style
-- reference or an image has none); the brand logo keeps its label.
create function public.relabel_source(source uuid, new_role public.source_role)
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
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('ready', 'failed', 'needs_model') then
    raise exception 'source_busy' using errcode = '22023';
  end if;
  if exists (select 1 from public.brand_kits k where k.logo_source_id = source) then
    raise exception 'brand_logo' using errcode = '22023';
  end if;
  if row.role = new_role then
    update public.sources s set suggested_role = null where s.id = source;
    return;
  end if;
  if row.role = 'fact_source' then
    delete from public.facts f where f.source_id = source and f.campaign_id is null;
  end if;
  update public.sources s
  set role = new_role, suggested_role = null, status = 'pending', error = null, error_code = null, error_params = '{}'
  where s.id = source;
  perform private.enqueue_job(row.workspace_id, 'ingest_extract', jsonb_build_object('source_id', source), 'ingest_extract:' || source::text);
end;
$$;

revoke execute on function public.relabel_source(uuid, public.source_role) from public, anon;
grant execute on function public.relabel_source(uuid, public.source_role) to authenticated;
