// Adversary k3 on the keep-alive route: the k2 fix trims the expected header `Bearer <CRON_SECRET>` with String.trim,
// "the way the header arrives". But String.trim strips every Unicode space (U+00A0 no-break space, which a secret
// copied from a web page or a rich-text note can end with), while an HTTP header value loses only space and tab (the
// Fetch standard also drops CR and LF). U+00A0 is a legal header byte (0xA0), so Vercel's `Bearer <CRON_SECRET>` reaches
// the route with the no-break space still on it, and the route, which expects the trimmed string, answers 401 for the
// very secret Vercel sends. Real: the route, supabase-js, and Node's HTTP stack (a local server on 127.0.0.1 reports
// what really arrives). Faked: fetch towards Supabase and the environment.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

const BASE = "test-cron-secret-0123456789";
const NBSP = " ";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** What a Node HTTP server really receives in `Authorization` when a client sends `value`. */
async function arrivesAs(value: string): Promise<string> {
  const server = createServer((req, res) => {
    res.end(JSON.stringify(req.headers.authorization ?? ""));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { headers: { authorization: value } });
    return JSON.parse(await r.text()) as string;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function run(secret: string, auth: string) {
  vi.stubEnv("CRON_SECRET", secret);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const fetchMock = vi.fn(async () => new Response(JSON.stringify("2026-11-30T09:00:00+00:00"), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/api/keepalive/route");
  const r = await GET(new Request("https://caracal.test/api/keepalive", { headers: { authorization: auth } }));
  return { status: r.status, queries: fetchMock.mock.calls.length };
}

describe("keep-alive and a CRON_SECRET that ends in a no-break space", () => {
  it("control: a secret with a trailing space matches what arrives for it", async () => {
    const arrived = await arrivesAs(`Bearer ${BASE} `);
    expect(arrived).toBe(`Bearer ${BASE}`);
    const r = await run(`${BASE} `, arrived);
    expect(r.status).toBe(200);
  });

  it("control: a wrong secret is still refused", async () => {
    const r = await run(`${BASE}${NBSP}`, `Bearer ${BASE}-wrong`);
    expect(r.status).toBe(401);
    expect(r.queries).toBe(0);
  });

  it("a secret ending in U+00A0 matches the header that really arrives for it", async () => {
    const sent = `Bearer ${BASE}${NBSP}`;
    // The header keeps the no-break space on the wire, so the route must too.
    const arrived = await arrivesAs(sent);
    expect(arrived).toBe(`Bearer ${BASE} `);
    const r = await run(`${BASE}${NBSP}`, arrived);
    expect(r.status).toBe(200);
    expect(r.queries).toBe(1);
  });
});
