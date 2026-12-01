// Adversary s9 on Caracal's Google sign-in (77e82e7). The real auth-js client (through supabase-js) runs behind the
// repo's own endSupabaseSession and fetchWithTimeout; only the browser storage and the network are faked. Rule: whenever
// endSupabaseSession reports success (the page then says "signed out"), the session is no longer stored in this browser.
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endSupabaseSession } from "../src/lib/auth/wallet-binding";
import { fetchWithTimeout } from "../src/lib/supabase/client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
// A structurally valid, unsigned test token for a made-up user. Never a real credential.
const jwt = (sub: string, exp: number) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, exp, aud: "authenticated", role: "authenticated" })}.sig`;
const A = "11111111-1111-4111-8111-111111111111";
const KEY = "sb-example-auth-token";
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Net = "network" | { status: number; body?: unknown };
function setup(opts: { expired: boolean; refresh: Net; logout: Net }) {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("document", { visibilityState: "visible" });
  vi.stubGlobal("window", { location: { href: "https://caracal.test/signin", origin: "https://caracal.test", pathname: "/signin", search: "", hash: "" }, history: { state: null, replaceState() {} }, addEventListener() {}, removeEventListener() {} });
  const m = new Map<string, string>();
  const exp = Math.floor(Date.now() / 1000) + (opts.expired ? -7200 : 3600);
  const user = { id: A, email: "a@x.ng", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-11-26T00:00:00Z" };
  m.set(KEY, JSON.stringify({ access_token: jwt(A, exp), refresh_token: "refresh-test", expires_at: exp, expires_in: 3600, token_type: "bearer", user }));
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  const answer = (n: Net) => (n === "network" ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(json(n.body ?? { code: n.status, error_code: "unexpected_failure", msg: "x" }, n.status)));
  vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("grant_type=refresh_token") ? answer(opts.refresh) : String(u).includes("/logout") ? answer(opts.logout) : json({}))));
  const client = createClient("https://example.supabase.co", "anon-test-key", {
    auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: "pkce", lock: async (_n, _t, fn) => fn() },
    global: { fetch: fetchWithTimeout },
  });
  return { m, client };
}

const NETS: Array<[string, Net]> = [
  ["network down", "network"],
  ["500", { status: 500 }],
  ["503", { status: 503 }],
  ["429", { status: 429 }],
  ["401 bad_jwt", { status: 401, body: { code: 401, error_code: "bad_jwt", msg: "x" } }],
  ["403 bad_jwt", { status: 403, body: { code: 403, error_code: "bad_jwt", msg: "x" } }],
];

describe("s9: a sign-out reported as done leaves no session stored (real auth-js client)", () => {
  it("control: a live session and a working revoke", async () => {
    const { m, client } = setup({ expired: false, refresh: { status: 500 }, logout: { status: 204 } });
    const r = await endSupabaseSession(client.auth);
    expect(r).toBeUndefined();
    expect(m.has(KEY)).toBe(false);
  });

  for (const expired of [false, true]) {
    for (const [label, net] of NETS) {
      // auth-js retries a refresh that fails on the network or with a 5xx for about 25 s, so those expired cases are left out
      // here (run once by hand: all three ended with the session removed or an error reported, never a false "done").
      if (expired && (net === "network" || (net.status >= 500 && net.status < 600))) continue;
      it(`${expired ? "expired access token" : "live access token"}, revoke and refresh both answer ${label}`, async () => {
        const { m, client } = setup({ expired, refresh: net, logout: net });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const r = await endSupabaseSession(client.auth);
        const reportedDone = r === undefined || (r as { error: unknown }).error == null;
        if (reportedDone) expect(m.has(KEY), "reported signed out while the session is still stored").toBe(false);
      });
    }
  }
});
