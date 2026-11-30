// Adversary s4 on the sign-in page. The real lib code (readSignInState, followAccount, followSignInOrOut) runs against
// the real supabase-js auth client (auth-js 2.119.2); only the browser (window, document), the network and storage are faked.
//
// Promise held to (apps/web/src/lib/auth/account.ts, followSignInOrOut, and the s3 row of docs/decisions.md): a page that
// could not verify its session "reloads once when supabase-js reports a sign-in or sign-out (... token refreshes and the
// first session read are not changes)". The reload is for ANOTHER tab's sign-in or sign-out; nothing in the browser
// changed when this tab merely came back into view. Goal 4: the page must not loop or churn.
//
// auth-js, on every hidden-to-visible change of a tab (GoTrueClient._onVisibilityChanged -> _recoverAndRefresh), re-announces
// the stored valid session as SIGNED_IN. followSignInOrOut takes that for a sign-in and reloads the page. So a tab that
// could not verify (Supabase unreachable, or refusing the session) reloads each time the person comes back to it, wiping
// any message on it (a failed sign-out's, say), and, if the person is offline, replacing it with the browser's error page.
// followAccount (a verified page) is not affected: the session's account is the same, so it ignores the event.
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { followAccount, followSignInOrOut, readSignInState } from "../src/lib/auth/account";
import { fetchWithTimeout } from "../src/lib/supabase/client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
// A structurally valid, unsigned test token for a made-up user. Never a real credential.
const jwt = (exp: number) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-A", exp, aud: "authenticated", role: "authenticated" })}.sig`;
const KEY = "sb-example-auth-token";
const USER = { id: "user-A", email: "a@x.ng", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-11-26T00:00:00Z" };

/** A browser with one tab: window and document just enough for auth-js, and a way to bring the tab back into view. */
function browser() {
  const handlers: Array<() => unknown> = [];
  const doc = { visibilityState: "visible" as "visible" | "hidden" };
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", {
    location: { href: "https://caracal.test/signin", origin: "https://caracal.test", search: "", hash: "" },
    addEventListener: (type: string, h: () => unknown) => void (type === "visibilitychange" && handlers.push(h)),
    removeEventListener() {},
  });
  return {
    /** Switch to another tab and back. */
    async comeBack() {
      doc.visibilityState = "hidden";
      await Promise.all(handlers.map((h) => h()));
      doc.visibilityState = "visible";
      await Promise.all(handlers.map((h) => h()));
      await new Promise((r) => setTimeout(r, 20));
    },
  };
}

function clientWithStoredSession() {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  const exp = Math.floor(Date.now() / 1000) + 3600; // signed in just now: a valid access token
  storage.setItem(KEY, JSON.stringify({ access_token: jwt(exp), refresh_token: "refresh-test", expires_at: exp, expires_in: 3600, token_type: "bearer", user: USER }));
  return createClient("https://example.supabase.co", "anon-test-key", {
    auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, lock: async (_n, _t, fn) => fn() },
    global: { fetch: fetchWithTimeout },
  });
}

describe("s4: coming back to a tab is not a sign-in or a sign-out", () => {
  it("control: a verified page does not reload when its tab comes back into view", async () => {
    const tab = browser();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(USER), { status: 200, headers: { "content-type": "application/json" } })));
    const client = clientWithStoredSession();
    const now = await readSignInState(client.auth);
    expect(now).toMatchObject({ kind: "verified", id: "user-A" });
    const reload = vi.fn();
    const stop = followAccount(client.auth, "user-A", reload);
    await tab.comeBack();
    stop();
    expect(reload).not.toHaveBeenCalled();
  });

  it("control: a page that could not verify does reload when the session really ends", async () => {
    browser();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const client = clientWithStoredSession();
    expect((await readSignInState(client.auth)).kind).toBe("unverified");
    const reload = vi.fn();
    const stop = followSignInOrOut(client.auth, reload);
    await client.auth.signOut({ scope: "local" }); // stands for another tab ending the session
    stop();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("an unverified page (Supabase unreachable) does not reload just because its tab came back into view", async () => {
    const tab = browser();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const client = clientWithStoredSession();
    expect((await readSignInState(client.auth)).kind).toBe("unverified");
    const reload = vi.fn();
    const stop = followSignInOrOut(client.auth, reload);
    await tab.comeBack(); // no sign-in, no sign-out, in this tab or any other
    stop();
    expect(reload).not.toHaveBeenCalled();
  });
});
