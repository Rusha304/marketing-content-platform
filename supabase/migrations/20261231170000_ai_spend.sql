-- What a workspace's AI calls have cost since midnight UTC, summed in the
-- database: a row read through the API stops at max_rows, which would let a
-- busy day's spend slip past the daily budget.
create function public.ai_spend_today(ws uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(c.cost_usd), 0)
  from public.ai_calls c
  where c.workspace_id = ws
    and c.cost_usd is not null
    and c.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
$$;

revoke execute on function public.ai_spend_today(uuid) from public, anon, authenticated;
grant execute on function public.ai_spend_today(uuid) to service_role;
