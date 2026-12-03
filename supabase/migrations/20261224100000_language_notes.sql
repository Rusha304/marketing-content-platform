-- How each language's posts were adapted to its readers: the register they
-- are written in and up to six notes on what changed and why, shown beside
-- the copy in the campaign's language comparison. Written by the job runner
-- with the posts, read by every member.

create type public.formality_level as enum ('casual', 'neutral', 'polite', 'formal');

create table public.campaign_language_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  campaign_id uuid not null,
  language text not null check (private.valid_language_tags(array[language])),
  formality public.formality_level not null,
  -- [{"aspect": "numbers_dates", "note": "..."} or {"aspect": ..., "template": "ja.numbersDates"}]
  notes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(notes) = 'array' and jsonb_array_length(notes) <= 6 and octet_length(notes::text) <= 4096),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, language),
  foreign key (workspace_id, campaign_id) references public.campaigns (workspace_id, id) on delete cascade
);

create index campaign_language_notes_workspace_idx on public.campaign_language_notes (workspace_id);

alter table public.campaign_language_notes enable row level security;

create policy campaign_language_notes_select on public.campaign_language_notes for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
grant select on public.campaign_language_notes to authenticated;
grant select, insert, update, delete on public.campaign_language_notes to service_role;

create trigger campaign_language_notes_touch before update on public.campaign_language_notes
  for each row execute function private.touch_updated_at();
