-- Keep-alive (Joshua, 30 Nov 2026). Supabase pauses a Free plan project after about a week without database
-- activity, and judging runs from Tue 1 Dec to the showcase on Sat 5 Dec. A daily Vercel cron calls this function
-- through the REST API (apps/web/src/app/api/keepalive/route.ts), so the database runs one real query a day.
--
-- It reads nothing and writes nothing: it returns the database's clock. Anyone holding the public anon key could call
-- it, which costs no more than any other request they could already make with that key.
create or replace function public.keepalive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select pg_catalog.now();
$$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
