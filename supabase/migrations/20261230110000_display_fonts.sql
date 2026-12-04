-- Two Latin display faces join the brand kit fonts: Bricolage Grotesque (a
-- characterful grotesque, for headings only) and Fraunces (an editorial serif,
-- fine for body text too). Both draw Hangul through Noto Sans KR in the app.
-- The lists keep the order of BRAND_FONTS in lib/design/fonts.ts, which a test
-- compares against; existing kits stay valid, since nothing was removed.

create or replace function private.brand_heading_fonts()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['noto-sans-kr', 'ibm-plex-sans-kr', 'nanum-myeongjo', 'gowun-dodum', 'black-han-sans', 'bricolage-grotesque', 'fraunces'] $$;

-- Display faces are for headings only.
create or replace function private.brand_body_fonts()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['noto-sans-kr', 'ibm-plex-sans-kr', 'nanum-myeongjo', 'gowun-dodum', 'fraunces'] $$;
