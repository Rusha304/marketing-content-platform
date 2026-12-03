-- The job runner reads the security log (the dashboard counts, the Security
-- page's quarantine) and cleans it up; it writes through record_security_event.
grant select, insert, update, delete on public.security_events to service_role;
