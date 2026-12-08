-- The job runner now saves designs itself (the art director's choices), so
-- the template check on the designs table must be callable by it.
grant execute on function private.template_keys() to service_role;
