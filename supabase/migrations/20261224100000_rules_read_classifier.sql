-- A content-type approval rule must not rest on a label the post's own
-- editor chooses: relabelling a promotional post "informative" would take it
-- out of an owners-only rule. So the classifier's reading is kept on every
-- post, beside the label people see and set, and a rule applies when either
-- says so. A person can still correct the label; they can no longer use it to
-- choose who approves.

-- The classifier's own reading, written at every check whatever the label says.
alter table public.post_variants add column classified_type public.content_type;

update public.post_variants p set classified_type = p.content_type
where p.content_type_source = 'classifier';

-- The matcher now also sees the type the campaign asked for, so it takes the
-- campaign's type as well as its objective.
drop function private.rule_matches(jsonb, public.post_variants, public.campaign_objective);

/**
 * Whether a rule's conditions hold for a post (of a campaign with this
 * objective and requested type). A content-type condition holds when the
 * post's label, the classifier's reading or the campaign's requested type is
 * one of its types, or when the label or the reading is missing: a rule never
 * lets a post through only because nothing has read it, or because someone
 * relabelled it.
 */
create function private.rule_matches(m jsonb, post public.post_variants, campaign_objective public.campaign_objective, campaign_type public.content_type)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (not m ? 'signals' or post.signals && array(select jsonb_array_elements_text(m -> 'signals')))
    and (not m ? 'channels' or post.channel::text in (select jsonb_array_elements_text(m -> 'channels')))
    and (not m ? 'languages' or exists (
      select 1 from jsonb_array_elements_text(m -> 'languages') v
      where lower(post.language) = lower(v) or lower(post.language) like lower(v) || '-%'))
    and (not m ? 'objectives' or campaign_objective::text in (select jsonb_array_elements_text(m -> 'objectives')))
    and (not m ? 'content_types'
      or post.content_type is null
      or post.classified_type is null
      or post.content_type::text in (select jsonb_array_elements_text(m -> 'content_types'))
      or post.classified_type::text in (select jsonb_array_elements_text(m -> 'content_types'))
      or campaign_type::text in (select jsonb_array_elements_text(m -> 'content_types')));
$$;

revoke execute on function private.rule_matches(jsonb, public.post_variants, public.campaign_objective, public.content_type) from public;

create or replace function private.rules_for(post public.post_variants)
returns setof public.approval_rules
language sql
stable
security definer
set search_path = ''
as $$
  select r.*
  from public.approval_rules r
  join public.campaigns c on c.id = post.campaign_id
  where r.workspace_id = post.workspace_id
    and r.enabled
    and private.rule_matches(r.match, post, c.objective, c.content_type)
  order by r.created_at;
$$;

create or replace function public.approval_rule_matches(ws uuid, conditions jsonb)
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not private.valid_rule_match(conditions) then
    raise exception 'invalid_rule' using errcode = '22023';
  end if;
  return (
    select count(*)
    from public.post_variants p
    join public.campaigns c on c.id = p.campaign_id
    where p.workspace_id = ws
      and p.status not in ('published')
      and private.rule_matches(conditions, p, c.objective, c.content_type)
  );
end;
$$;

-- Posts not yet approved are checked again, so each has the classifier's reading.
select private.enqueue_job(p.workspace_id, 'check_post', jsonb_build_object('post_id', p.id, 'campaign_id', p.campaign_id),
  'check_post:' || p.id::text)
from public.post_variants p
where p.status in ('draft', 'in_review', 'changes_requested') and p.checked_at is not null and not p.busy;

update public.post_variants p set checked_at = null
where p.status in ('draft', 'in_review', 'changes_requested') and p.checked_at is not null and not p.busy;
