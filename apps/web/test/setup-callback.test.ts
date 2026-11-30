// The guided setup (Joshua, 30 Nov): a sign-in that went through lands on /setup, which sends someone already set up
// on to Home. Real: the callback route. Faked: the Supabase server client (the exchange's answer).
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/lib/supabase/server");
  vi.resetModules();
});

async function callback(error: unknown) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  vi.doMock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: async () => ({ error }) } }) }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/auth/callback/route");
  return new URL((await GET(new Request("https://caracal.test/auth/callback?code=ab12"))).headers.get("location")!);
}

describe("sign-in lands on the guided setup", () => {
  it("a code exchange that went through goes to /setup, same origin", async () => {
    const to = await callback(null);
    expect(to.href).toBe("https://caracal.test/setup");
  });

  it("control: a failed exchange still goes back to /signin with a fixed code", async () => {
    const to = await callback({ code: "flow_state_expired", message: "expired" });
    expect(to.pathname + to.search).toBe("/signin?error=expired");
  });
});
