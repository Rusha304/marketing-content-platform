-- Four more post designs: an offer poster, an editorial layout, a spotlight
-- and a sticker style. The list must match TEMPLATE_KEYS in
-- lib/campaigns/model.ts.
--
-- Everything that checks a template (the designs table's check, save_design,
-- starting_template) calls this function when it runs, so replacing it is
-- enough. The list only grows, so no stored design stops being valid.

create or replace function private.template_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'photo-overlay', 'split', 'announcement', 'offer-badge', 'quote', 'carousel',
    'offer-poster', 'editorial', 'spotlight', 'sticker'
  ];
$$;
