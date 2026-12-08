-- Kits made only by setting a logo, before colours could stay open, hold the
-- app's default colours and fonts as if an owner had chosen them. Those are
-- opened again, so graphics take the AI's reading of the brand instead. A kit
-- an owner saved with anything else is left as it is.
update public.brand_kits
set colors_saved = false
where colors = '{"primary": "#1e3a5f", "secondary": "#5b6b7f", "accent": "#c2410c", "background": "#ffffff", "text": "#111827"}'::jsonb
  and fonts = '{"heading": "bricolage-grotesque", "body": "noto-sans-kr"}'::jsonb
  and voice_notes = '';
