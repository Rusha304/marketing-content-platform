-- A person can close what the AI review left for them, once they have
-- looked: the review only advises. A detail the owner left out is closed by
-- rewriting the post, never by marking it checked.

create or replace function public.resolve_flag(flag uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.flags;
begin
  select * into target from public.flags f where f.id = flag;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.kind not in ('unverified_claim', 'review_issue') then
    raise exception 'flag_not_closable' using errcode = '22023';
  end if;
  update public.flags f set status = 'resolved', resolved_by = uid, resolved_at = now()
  where f.id = flag and f.status = 'open';
end;
$$;
