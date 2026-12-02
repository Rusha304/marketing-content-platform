-- The spec passes any language a user picks through to generation, so the
-- workspace's default post language only needs to look like a language tag
-- (for example en, ko, pt-BR). The interface itself offers English and Korean.
alter table public.workspaces drop constraint workspaces_default_language_check;
alter table public.workspaces
  add constraint workspaces_default_language_check
  check (default_language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$');
