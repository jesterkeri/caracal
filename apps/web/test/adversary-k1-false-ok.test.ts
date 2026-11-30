// Adversary k1 on the keep-alive route: a run is reported ok when its query never ran, and a secret that carries
// surrounding whitespace can never match. Real: the route and supabase-js. Faked: fetch and the environment.
//
// supabase-js (postgrest-js 2.119.2, dist/index.cjs processResponse) turns a 404 with an empty body into
// status 204 with no error, parses a non-ok body with JSON.parse and treats `null` as no error, and accepts any JSON
// body on a 2xx. The route only looks at `error`, so none of these is reported as a failed run.
import { afterEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-cron-secret-0123456789";
const URL_ = "https://abc.supabase.co";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

type Answer = { status: number; body: string };

async function run(opts: { secret?: string; auth?: string; answer?: Answer } = {}) {
  const { secret = SECRET, auth = `Bearer ${SECRET}`, answer = { status: 200, body: JSON.stringify("2026-11-30T09:00:00+00:00") } } = opts;
  vi.stubEnv("CRON_SECRET", secret);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const fetchMock = vi.fn(async () => new Response(answer.body, { status: answer.status }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/api/keepalive/route");
  const r = await GET(new Request("https://caracal.test/api/keepalive", { headers: { authorization: auth } }));
  return { status: r.status, text: await r.text(), calls: fetchMock.mock.calls.length };
}

describe("keep-alive reports a run that did not happen as ok", () => {
  it("control: a real timestamp answer is ok and a PostgREST error is a failure", async () => {
    expect((await run()).status).toBe(200);
    const bad = await run({ answer: { status: 404, body: JSON.stringify({ code: "PGRST202", message: "missing" }) } });
    expect(bad.status).toBe(502);
  });

  it("a 404 with an empty body (nothing answered the query) is a failed run, not ok", async () => {
    const r = await run({ answer: { status: 404, body: "" } });
    expect(r.calls).toBe(1);
    expect(r.status).toBe(502);
  });

  it("a 503 whose body is the JSON text null is a failed run, not ok", async () => {
    const r = await run({ answer: { status: 503, body: "null" } });
    expect(r.status).toBe(502);
  });

  it("a 200 that is not a timestamp (some other server at the configured URL) is a failed run, not ok", async () => {
    const r = await run({ answer: { status: 200, body: JSON.stringify({ message: "Welcome to nginx" }) } });
    expect(r.status).toBe(502);
  });
});

describe("keep-alive and a CRON_SECRET with surrounding whitespace", () => {
  it("control: a secret without whitespace matches its own Bearer header", async () => {
    expect((await run()).status).toBe(200);
  });

  it("a secret with a trailing space still matches the header Vercel sends for it", async () => {
    // Vercel sends `Bearer <CRON_SECRET>`; an HTTP server and the Headers class both trim trailing whitespace from the
    // value, so the route sees `Bearer <secret>` while it compares against `Bearer <secret> `.
    const secret = `${SECRET} `;
    const r = await run({ secret, auth: `Bearer ${secret}` });
    expect(r.status).toBe(200);
  });
});
