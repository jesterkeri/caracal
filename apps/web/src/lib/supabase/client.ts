"use client";
import { createBrowserClient } from "@supabase/ssr";
import { supabaseEnv } from "./env";

export { SUPABASE_REQUEST_TIMEOUT_MS, fetchWithDeadline, fetchWithTimeout } from "./deadline";
import { fetchWithTimeout } from "./deadline";

export function supabaseBrowser() {
  const { url, anonKey } = supabaseEnv();
  // Each Google sign-in keeps its own PKCE verifier, and its flow id travels on the callback address (sb_flow_id), so
  // two sign-ins started in two tabs each finish with their own verifier (Codex sign-in R2). The Supabase redirect allow
  // list must tolerate the extra query parameter: Caracal's entries end in "/**", and the Site URL's origin always passes.
  return createBrowserClient(url, anonKey, { global: { fetch: fetchWithTimeout }, auth: { experimental: { appendPkceFlowIdToRedirects: true } } });
}
