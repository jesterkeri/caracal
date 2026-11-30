// Adversary d38: the payments route and the tax estimate route must never answer 500 for a body a hostile caller sends
// (goal: "answer 500 for input a hostile caller sends"). Real: both routes with their parsers and limiters, clientKey on Vercel
// (VERCEL=1, a fresh address per request so no limit is reached). Faked: fetch (no network; a body that gets past the parser
// meets an unreachable RPC) and @caracal/tax, which may not resolve through the worktree's links.
// Passes on 743176b (no defect found); kept as a regression guard.
import { StrKey } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@caracal/tax", () => ({ DISCLAIMER: "d", estimate: () => ({ status: "refused", reasons: [], disclaimer: "d" }), getRules: () => ({}) }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no network")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const wallet = StrKey.encodeContract(Buffer.alloc(32, 9));
const bodies: [string, BodyInit | null, Record<string, string>?][] = [
  ["null", "null"],
  ["array", "[]"],
  ["empty", ""],
  ["no body", null],
  ["string", '"x"'],
  ["wallet is an object", '{"wallet":{}}'],
  ["wallet is an array", JSON.stringify({ wallet: [wallet] })],
  ["proto key", `{"wallet":"${wallet}","__proto__":{"x":1}}`],
  ["deep nesting", "[".repeat(900) + "]".repeat(900)],
  ["not UTF-8", new Uint8Array([0xff, 0xfe, 0x7b, 0x7d])],
  ["short content-length", '{"wallet":"x"}', { "content-length": "5" }],
  ["content-length not a number", '{"wallet":"x"}', { "content-length": "abc" }],
  ["oversize", "x".repeat(20_000)],
  ["answer keyed constructor", JSON.stringify({ wallet, otherIncome: { kind: "all-in-caracal" }, classifications: { constructor: "income" } })],
  ["answer keyed __proto__", `{"wallet":"${wallet}","otherIncome":{"kind":"all-in-caracal"},"classifications":{"__proto__":"income"}}`],
  ["200-digit naira", JSON.stringify({ wallet, annualRentNgn: "9".repeat(200), otherIncome: { kind: "elsewhere", amountNgn: "9".repeat(200), note: "n" } })],
  ["note is an object", JSON.stringify({ wallet, otherIncome: { kind: "elsewhere", amountNgn: "1", note: {} } })],
];

describe.each(["money/earnings", "tax/estimate"] as const)("adversary d38: hostile bodies to /%s", (path) => {
  it("control: a well-formed request for a wallet with no reachable network is answered, not a 500", async () => {
    const { POST } = path === "money/earnings" ? await import("../src/app/money/earnings/route") : await import("../src/app/tax/estimate/route");
    const body = path === "money/earnings" ? { wallet } : { wallet, otherIncome: { kind: "all-in-caracal" } };
    const res = await POST(new Request(`https://caracal.test/${path}`, { method: "POST", headers: { "x-forwarded-for": "198.51.100.250" }, body: JSON.stringify(body) }));
    expect(res.status).toBeLessThan(500);
  });

  it("no body in the list gets a 500", async () => {
    const { POST } = path === "money/earnings" ? await import("../src/app/money/earnings/route") : await import("../src/app/tax/estimate/route");
    let n = 0;
    for (const [name, body, headers] of bodies) {
      const res = await POST(new Request(`https://caracal.test/${path}`, { method: "POST", headers: { "x-forwarded-for": `198.51.100.${++n}`, ...(headers ?? {}) }, body }));
      const text = await res.text();
      expect(res.status, `${name}: ${text.slice(0, 200)}`).not.toBe(500);
    }
  });
});
