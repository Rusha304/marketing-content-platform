-- An owner may approve any post, their own too. Others still need someone
-- else to approve what they submitted (while someone else can), and approval
-- rules still decide which roles may approve at all.
create or replace function private.eligible_approvers(post public.post_variants)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with allowed as (
    select m.user_id, m.role
    from public.workspace_members m
    where m.workspace_id = post.workspace_id and m.status = 'active' and m.role = any (private.approving_roles(post))
  )
  select coalesce(array_agg(a.user_id), '{}')
  from allowed a
  where a.role = 'owner'
     or a.user_id is distinct from post.submitted_by
     or not exists (select 1 from allowed other where other.user_id is distinct from post.submitted_by);
$$;

revoke execute on function private.eligible_approvers(public.post_variants) from public;
