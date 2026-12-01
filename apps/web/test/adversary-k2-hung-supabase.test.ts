// Adversary k2 on the keep-alive route: a Supabase that stops answering (after the headers, or while the body drips)
// must still end in a failed run inside the route's bound. Real: the route, supabase-js and Node's own fetch against a
// local HTTP server (no real service). Faked: the environment, and AbortSignal.timeout's length (10 s shortened to
// 400 ms so the test is quick; the route's own wiring of the signal is what is under test).
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-cron-secret-0123456789";
let server: Server | undefined;
const open: ServerResponse[] = [];

afterEach(async () => {
  for (const r of open.splice(0)) r.destroy();
  const s = server;
  server = undefined;
  if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const s = createServer((req, res) => {
    open.push(res);
    handler(req, res);
  });
  server = s;
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

async function run(url: string) {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const real = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => real(400));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { GET } = await import("../src/app/api/keepalive/route");
  const t0 = Date.now();
  const r = await GET(new Request("https://caracal.test/api/keepalive", { headers: { authorization: `Bearer ${SECRET}` } }));
  return { status: r.status, ms: Date.now() - t0 };
}

describe("keep-alive against a Supabase that stops answering", () => {
  it("control: a prompt answer with the database's clock is ok", async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify("2026-11-30T09:00:00.123456+00:00"));
    });
    expect((await run(url)).status).toBe(200);
  });

  it("never answering at all is a failed run within the bound", async () => {
    const url = await serve(() => {});
    const r = await run(url);
    expect(r.status).toBe(502);
    expect(r.ms).toBeLessThan(3000);
  });

  it("headers sent, body never finished, is a failed run within the bound", async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('"2026-11-30T09:00');
    });
    const r = await run(url);
    expect(r.status).toBe(502);
    expect(r.ms).toBeLessThan(3000);
  });

  it("a body dripped one byte at a time is a failed run within the bound", async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      const t = setInterval(() => res.write(" "), 50);
      res.on("close", () => clearInterval(t));
    });
    const r = await run(url);
    expect(r.status).toBe(502);
    expect(r.ms).toBeLessThan(3000);
  });

  it("a 503 with Retry-After (which postgrest-js retries for GET only) is one attempt, not a wait", async () => {
    let hits = 0;
    const url = await serve((_req, res) => {
      hits++;
      res.writeHead(503, { "content-type": "application/json", "retry-after": "5" });
      res.end(JSON.stringify({ code: "PGRST002", message: "schema cache" }));
    });
    const r = await run(url);
    expect(r.status).toBe(502);
    expect(hits).toBe(1);
    expect(r.ms).toBeLessThan(3000);
  });
});
