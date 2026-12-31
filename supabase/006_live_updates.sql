-- Added 31 Dec, then withdrawn the same day: live updates through Supabase's live feed.
--
-- The first version published the events table on the supabase_realtime publication. A live check with a client
-- that was NOT signed in still received new log rows (which include client names and email addresses), although
-- the table's row-level security and grants allow team members only. The table was removed from the publication
-- within minutes. Only test data (KT-0019) was written while it was published.
--
-- Live updates now use ordinary signed-in reads instead: each open page asks for log rows newer than the last one
-- it saw, every few seconds, under the same row-level security as every other read. Nothing is published.
alter publication supabase_realtime drop table if exists public.events;
