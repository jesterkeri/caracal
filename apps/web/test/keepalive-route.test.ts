// The keep-alive route (Joshua, 30 Nov): answers only Vercel's cron (Bearer CRON_SECRET), refuses everything when no
// usable CRON_SECRET is set, runs one query (POST /rest/v1/rpc/keepalive) and reports a failed query as a failure.
// Real: the route and supabase-js. Faked: fetch (no call reaches Supabase) and the environment.
import { afterEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-cron-secret-0123456789";
const URL_ = "https://abc.supabase.co";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

type Answer = { status: number; body: unknown } | "throw";

async function call(opts: { secret?: string | null; auth?: string | null; answer?: Answer; supabase?: boolean } = {}) {
  const { secret = SECRET, auth = `Bearer ${SECRET}`, answer = { status: 200, body: "2026-11-30T09:00:00+00:00" }, supabase = true } = opts;
  vi.stubEnv("CRON_SECRET", secret ?? "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", supabase ? URL_ : "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", supabase ? "anon-test-key" : "");
  const sent: { url: string; method: string; apikey: string | null }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      sent.push({ url: String(input), method: init?.method ?? "GET", apikey: headers.get("apikey") });
      if (answer === "throw") throw new TypeError("fetch failed");
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
    }),
  );
  const logs = vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/api/keepalive/route");
  const headers = new Headers();
  if (auth !== null) headers.set("authorization", auth);
  const r = await GET(new Request("https://caracal.test/api/keepalive", { headers }));
  return { status: r.status, text: await r.text(), sent, logged: logs.mock.calls.map((c) => c.join(" ")).join("\n") };
}

describe("keep-alive route", () => {
  it("control: Vercel's cron request runs the one query and answers ok", async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.text).toBe("ok");
    expect(r.sent).toEqual([{ url: `${URL_}/rest/v1/rpc/keepalive`, method: "POST", apikey: "anon-test-key" }]);
  });

  it.each([
    ["no Authorization header", null],
    ["a wrong secret", "Bearer not-the-secret-at-all-000"],
    ["the secret without Bearer", SECRET],
    ["the secret with extra text", `Bearer ${SECRET}x`],
    ["an empty bearer", "Bearer "],
  ])("refuses %s, and sends nothing to Supabase", async (_n, auth) => {
    const r = await call({ auth });
    expect(r.status).toBe(401);
    expect(r.sent).toEqual([]);
  });

  it.each([
    ["no CRON_SECRET", null],
    ["a CRON_SECRET shorter than 16 characters", "short-secret"],
  ])("with %s every request is refused, even one matching it", async (_n, secret) => {
    const r = await call({ secret, auth: `Bearer ${secret ?? ""}` });
    expect(r.status).toBe(401);
    expect(r.sent).toEqual([]);
  });

  it("a query Supabase refuses (the function missing) is a failed run, logged by code only", async () => {
    const r = await call({ answer: { status: 404, body: { code: "PGRST202", message: "Could not find the function public.keepalive", details: null, hint: null } } });
    expect(r.status).toBe(502);
    expect(r.logged).toContain("PGRST202");
    expect(r.logged).not.toContain(SECRET);
  });

  it("a query that cannot reach Supabase is a failed run, not ok", async () => {
    const r = await call({ answer: "throw" });
    expect(r.status).toBe(502);
    expect(r.logged).not.toContain(SECRET);
  });

  it.each([["a bare number", "12"], ["a date with no time", "2026-11-30"]])("a 200 whose answer is %s is not the database's clock: a failed run", async (_n, body) => {
    const r = await call({ answer: { status: 200, body } });
    expect(r.status).toBe(502);
  });

  it("Supabase not set up on the deployment: a failed run with a fixed message", async () => {
    const r = await call({ supabase: false });
    expect(r.status).toBe(500);
    expect(r.sent).toEqual([]);
  });
});

describe("the cron and the migration agree with the route", () => {
  it("vercel.json runs /api/keepalive daily, and the migration defines public.keepalive() for anon", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "../vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(cfg.crons).toEqual([{ path: "/api/keepalive", schedule: "0 9 * * *" }]);
    const sql = fs.readFileSync(path.join(__dirname, "../../../supabase/migrations/20261130000000_keepalive.sql"), "utf8");
    expect(sql).toMatch(/create or replace function public\.keepalive\(\)/);
    expect(sql).toMatch(/grant execute on function public\.keepalive\(\) to anon/);
  });
});
