-- Approval rules can match content types (from M15): "promotional posts need
-- an owner". Both functions change together, as valid_rule_match accepts a
-- key only once rule_matches reads it.

create or replace function private.valid_rule_match(m jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when m is null or jsonb_typeof(m) <> 'object' then false else coalesce(
    (select coalesce(bool_and(key in ('signals', 'channels', 'languages', 'objectives', 'content_types')), true) from jsonb_object_keys(m) key)
    and (select coalesce(bool_and(
          case when jsonb_typeof(value) = 'array'
            then jsonb_array_length(value) between 1 and 20
              and (select bool_and(jsonb_typeof(item) = 'string') from jsonb_array_elements(value) item)
            else false end), true)
        from jsonb_each(m))
    and (not m ? 'signals' or (select bool_and(v in ('price', 'discount', 'date')) from jsonb_array_elements_text(m -> 'signals') v))
    and (not m ? 'channels' or (select bool_and(v in ('bluesky', 'linkedin', 'instagram', 'facebook')) from jsonb_array_elements_text(m -> 'channels') v))
    and (not m ? 'objectives' or (select bool_and(v in ('promotion', 'launch', 'event', 'awareness')) from jsonb_array_elements_text(m -> 'objectives') v))
    and (not m ? 'languages' or (select bool_and(v ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$') from jsonb_array_elements_text(m -> 'languages') v))
    and (not m ? 'content_types' or (
      select bool_and(v in (select unnest(enum_range(null::public.content_type))::text))
      from jsonb_array_elements_text(m -> 'content_types') v
    )),
    false) end;
$$;

/**
 * Whether a rule's conditions hold for a post (of a campaign with this
 * objective). A post with no content type yet matches any content-type
 * condition: a rule never lets a post through only because nothing has
 * labelled it.
 */
create or replace function private.rule_matches(m jsonb, post public.post_variants, campaign_objective public.campaign_objective)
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
    and (not m ? 'content_types' or post.content_type is null
      or post.content_type::text in (select jsonb_array_elements_text(m -> 'content_types')));
$$;
