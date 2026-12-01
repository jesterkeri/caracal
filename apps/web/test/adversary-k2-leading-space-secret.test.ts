// Adversary k2 on the keep-alive route: the k1 fix trims CRON_SECRET so a trailing space or newline can match, but the
// trim also strips LEADING whitespace, which an HTTP header keeps inside its value (only the ends of the whole value are
// trimmed). Vercel sends `Bearer <CRON_SECRET>` verbatim, so a secret pasted with a leading space arrives as
// `Bearer  <secret>` (two spaces) while the route now expects `Bearer <secret>` (one). Before the k1 fix this case
// matched. Real: the route and supabase-js. Faked: fetch and the environment.
import { afterEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-cron-secret-0123456789";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function run(secret: string, auth: string) {
  vi.stubEnv("CRON_SECRET", secret);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const fetchMock = vi.fn(async () => new Response(JSON.stringify("2026-11-30T09:00:00+00:00"), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/api/keepalive/route");
  // The Headers class, like an HTTP server, trims the ends of a value and keeps whitespace inside it.
  const r = await GET(new Request("https://caracal.test/api/keepalive", { headers: { authorization: auth } }));
  return { status: r.status, queries: fetchMock.mock.calls.length };
}

describe("keep-alive and a CRON_SECRET with leading whitespace", () => {
  it("control: a trailing-space secret still matches the header Vercel sends for it", async () => {
    const r = await run(`${SECRET} `, `Bearer ${SECRET} `);
    expect(r.status).toBe(200);
  });

  it("control: the same secret with no whitespace is refused when the header carries a different one", async () => {
    const r = await run(SECRET, `Bearer  ${SECRET}`);
    expect(r.status).toBe(401);
    expect(r.queries).toBe(0);
  });

  it("a leading-space secret still matches the header Vercel sends for it", async () => {
    const r = await run(` ${SECRET}`, `Bearer  ${SECRET}`);
    expect(r.status).toBe(200);
    expect(r.queries).toBe(1);
  });
});
