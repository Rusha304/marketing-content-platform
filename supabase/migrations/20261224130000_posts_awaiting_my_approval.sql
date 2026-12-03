-- The dashboard told every reviewer that each post in review waited for them,
-- though approval rules (M11) may reserve a post for owners and nobody
-- approves their own submission while someone else can. It now counts only
-- the posts the viewer may approve, as transition_post would decide.

create function public.posts_awaiting_my_approval(ws uuid)
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return (
    select count(*)
    from public.post_variants p
    where p.workspace_id = ws and p.status = 'in_review' and uid = any (private.eligible_approvers(p))
  );
end;
$$;

revoke execute on function public.posts_awaiting_my_approval(uuid) from public, anon;
grant execute on function public.posts_awaiting_my_approval(uuid) to authenticated;
