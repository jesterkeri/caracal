// Keep-alive (Joshua, 30 Nov 2026). Supabase pauses a Free plan project after about a week without database
// activity, which would break sign-in during judging and the showcase. Vercel's cron (apps/web/vercel.json) calls this
// route once a day, and it runs one real query: public.keepalive(), which returns the database's clock and touches no
// data (supabase/migrations/20261130000000_keepalive.sql).
//
// The route is public on the internet, so it answers only a request carrying Vercel's cron header,
// `Authorization: Bearer <CRON_SECRET>`, which Vercel sends when CRON_SECRET is set on the project. With no
// CRON_SECRET (or one shorter than 16 characters) it refuses every request (fail closed). It logs only fixed text
// and Supabase's error code, never the secret or a header.

import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

/** How long the query may take before the run is reported as failed. */
const QUERY_TIMEOUT_MS = 10_000;

/** Whether this request carries the cron secret. Compares digests, so the time taken says nothing about the secret. */
function fromCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = request.headers.get("authorization") ?? "";
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(`Bearer ${secret}`));
}

export async function GET(request: Request): Promise<Response> {
  if (!fromCron(request)) return new Response("Unauthorized", { status: 401 });
  const env = supabaseEnvOrNull();
  if (!env) {
    console.error("keep-alive: Supabase is not set up on this deployment");
    return new Response("Supabase is not set up", { status: 500 });
  }
  const supabase = createClient(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(QUERY_TIMEOUT_MS) }) },
  });
  try {
    const { error } = await supabase.rpc("keepalive");
    if (error) {
      console.error("keep-alive: the query failed:", error.code || "no code");
      return new Response("The keep-alive query failed", { status: 502 });
    }
  } catch (e) {
    console.error("keep-alive: the query threw:", e instanceof Error ? e.name : "unknown");
    return new Response("The keep-alive query failed", { status: 502 });
  }
  return new Response("ok", { status: 200, headers: { "cache-control": "no-store" } });
}
