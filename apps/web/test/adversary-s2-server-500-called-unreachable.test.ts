// Adversary s2: a Supabase 500 on the sign-in code exchange is shown as "We could not reach the sign-in service. Check
// your connection", although Supabase did answer.
//
// Promise (docs/decisions.md 2026-11-26, adversary r4c row): "A code exchange error is 'unreachable' only when auth-js
// reports no usable answer: an AuthRetryableFetchError (no answer, the request deadline, or a 502, 503 or 504 gateway
// answer) or status 0; an answer Supabase gave, such as a 500, gets the generic message." Also the header of
// signin-errors.ts exchangeErrorCode: "An answer Supabase did give, such as a 500, is not 'could not reach'".
//
// Why the existing test (adversary-r4c-exchange-500.test.ts) does not see it: it builds the error by hand as an
// AuthApiError with status 500. The locked auth-js (2.119.2, pnpm-lock.yaml) never produces that: its handleError throws
// AuthRetryableFetchError, carrying the real status, for 500 to 504 and 520 to 530 (NETWORK_ERROR_CODES in auth-js
// lib/fetch.js). exchangeErrorCode takes every AuthRetryableFetchError for "no answer". Here the real
// @supabase/ssr client runs against a stand-in network answer, so the error is the one the library really makes.
import { createServerClient } from "@supabase/ssr";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGNIN_ERRORS } from "../src/lib/auth/signin-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("next/headers");
  vi.resetModules();
});

/** What /auth/callback sends the person to, when Supabase's token endpoint answers `answer` to the code exchange. */
async function callbackAnswered(answer: Response): Promise<URL> {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  // A cookie jar holding a real sign-in verifier, written by the real client the way the sign-in start writes it.
  const jar = new Map<string, string>();
  const all = () => [...jar].map(([name, value]) => ({ name, value }));
  const starter = createServerClient("https://abc.supabase.co", "anon-test-key", {
    cookies: { getAll: all, setAll: (cs) => void cs.forEach((c) => (c.value === "" ? jar.delete(c.name) : jar.set(c.name, c.value))) },
  });
  await starter.auth.signInWithOAuth({ provider: "google", options: { redirectTo: "https://caracal.test/auth/callback", skipBrowserRedirect: true } });
  vi.stubGlobal("fetch", vi.fn(async () => answer));
  vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: all, set: (n: string, v: string) => (v === "" ? jar.delete(n) : jar.set(n, v)) }) }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/auth/callback/route");
  const r = await GET(new Request("https://caracal.test/auth/callback?code=ab12"));
  return new URL(r.headers.get("location")!);
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("s2: what the sign-in page is told when Supabase's token endpoint answers", () => {
  it("control: a 503 gateway answer is 'unreachable', as the decision says", async () => {
    const to = await callbackAnswered(new Response("<html>Service Unavailable</html>", { status: 503 }));
    expect(to.searchParams.get("error")).toBe("unreachable");
  });

  it("control: an answer that names an expired attempt is 'expired'", async () => {
    const to = await callbackAnswered(json(400, { code: 400, error_code: "flow_state_not_found", msg: "invalid flow state, no valid flow state found" }));
    expect(to.searchParams.get("error")).toBe("expired");
  });

  it("a 500 that Supabase answered with its own error body is not blamed on the person's connection", async () => {
    const to = await callbackAnswered(json(500, { code: 500, error_code: "unexpected_failure", msg: "Database error saving new user" }));
    const shown = SIGNIN_ERRORS[to.searchParams.get("error") as keyof typeof SIGNIN_ERRORS];
    expect(shown, `the page would say: "${shown}"`).not.toBe(SIGNIN_ERRORS.unreachable);
  });
});
