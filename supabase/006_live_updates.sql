-- Run after 005_revisions.sql. Added 31 Dec: live updates and in-app notifications.
--
-- Every change to a proposal writes one row to events. Publishing that table on Supabase's live feed lets each
-- open page hear about a change within a second or two (Jo approves on her phone; Sam's laptop updates and says so).
-- The feed obeys the same row-level security as a normal read: only signed-in team members receive rows, and the
-- client's page (no sign-in) receives nothing. Pages also re-check every 30 s, in case the live connection drops.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'events') then
    alter publication supabase_realtime add table public.events;
  end if;
end $$;
