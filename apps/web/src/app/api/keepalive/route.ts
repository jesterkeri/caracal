// Keep-alive (Joshua, 30 Nov 2026). Supabase pauses a Free plan project after about a week without database
// activity, which would break sign-in during judging and the showcase. Vercel's cron (apps/web/vercel.json) calls this
// route once a day, and it runs one real query: public.keepalive(), which returns the database's clock and touches no
// data (supabase/migrations/20261130000000_keepalive.sql).
//
// The route is public on the internet, so it answers only a request carrying Vercel's cron header,
// `Authorization: Bearer <CRON_SECRET>`, which Vercel sends when CRON_SECRET is set on the project. With no
// CRON_SECRET (or one shorter than 16 characters once trimmed) it refuses every request (fail closed). A run is ok only
// when the function answered with the database's clock; anything else is a failed run (502). It logs only fixed text
// and Supabase's error code or HTTP status, never the secret or a header.

import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

/** How long the query may take before the run is reported as failed: under a 10 s function limit, so the route answers. */
const QUERY_TIMEOUT_MS = 8_000;

/** Whether this request carries the cron secret. Compares digests, so the time taken says nothing about the secret. */
function fromCron(request: Request): boolean {
  // Read first, so the route is plainly per request (never prerendered), whatever the secret's state.
  const given = request.headers.get("authorization") ?? "";
  const secret = process.env.CRON_SECRET ?? "";
  if (headerTrim(secret).length < 16) return false;
  // A header value arrives with only its two ends trimmed, so the expected header is trimmed the same way: a secret
  // pasted with a trailing space or newline still matches (adversary k1), one with a leading space keeps it inside the
  // value, after "Bearer " (adversary k2), and other spaces such as U+00A0 are part of the value (adversary k3).
  const expected = headerTrim(`Bearer ${secret}`);
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** Trims what an HTTP header value loses at its ends (space, tab, CR, LF), and nothing else, unlike String.trim. */
const headerTrim = (s: string) => s.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

/** The database's clock as PostgREST returns a timestamptz: an ISO date and time, which Date can read. */
const CLOCK = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:?\d{2})?|Z)$/;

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
    const { data, error, status } = await supabase.rpc("keepalive");
    if (error) {
      console.error("keep-alive: the query failed:", error.code || "no code");
      return new Response("The keep-alive query failed", { status: 502 });
    }
    // supabase-js reports some answers that ran no query as no error (a 404 with an empty body, a body of null, any
    // JSON from another server at that address), so only the function's own answer counts: a 200 carrying the
    // database's clock (adversary k1).
    if (status !== 200 || typeof data !== "string" || !CLOCK.test(data) || Number.isNaN(Date.parse(data))) {
      console.error("keep-alive: the answer was not the database's clock; status", status);
      return new Response("The keep-alive query failed", { status: 502 });
    }
  } catch (e) {
    console.error("keep-alive: the query threw:", e instanceof Error ? e.name : "unknown");
    return new Response("The keep-alive query failed", { status: 502 });
  }
  return new Response("ok", { status: 200, headers: { "cache-control": "no-store" } });
}
