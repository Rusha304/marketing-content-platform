-- What the model first read for each fact. People can correct the subject and
-- value, but these stay, so a later pass over the same text can recognise a
-- corrected fact instead of adding its original value back as a new one.

alter table public.facts
  add column extracted_subject text,
  add column extracted_value_text text;

update public.facts set extracted_subject = subject, extracted_value_text = value_text;

create function private.fact_keep_origin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.extracted_subject := coalesce(new.extracted_subject, new.subject);
  new.extracted_value_text := coalesce(new.extracted_value_text, new.value_text);
  return new;
end;
$$;

revoke execute on function private.fact_keep_origin() from public;

-- Filled on every insert, so they are never empty, though the columns allow it
-- to keep inserts simple.
create trigger facts_keep_origin before insert on public.facts
  for each row execute function private.fact_keep_origin();

-- The column grant for people stays (subject, value_text, value_number,
-- currency, value_date, status), so these two cannot be changed from the
-- browser.
