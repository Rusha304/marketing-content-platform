-- Uploaded images stay in the sources bucket; keyframes and page preview
-- images go to the assets bucket. Each asset records where its file lives.
alter table public.assets
  add column bucket text not null default 'assets' check (bucket in ('sources', 'assets'));
alter table public.assets drop constraint assets_storage_path_key;
alter table public.assets add constraint assets_bucket_path_key unique (bucket, storage_path);
