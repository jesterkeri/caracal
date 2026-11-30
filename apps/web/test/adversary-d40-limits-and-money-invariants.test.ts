// Adversary d40 (a fresh, goal-briefed pass on 9896163): attacks that did NOT break the code, kept as regression guards.
// 1. One wallet cannot get more than its 10 relay sends a minute from one address by alternating V1 and V2 address
//    credentials (two spellings of the same signature entry): both count under the same wallet.
// 2. One wallet cannot get more than its 6 payments reads a minute from one address by spelling its address another way
//    (lower case, padding, spaces): a non-canonical spelling is refused at the parser, before any count is taken, and a
//    request refused at the parser uses up nothing of the wallet's count.
// 3. nextDue (a bill's or subscription's next date) agrees with a naive month-by-month model over 20,000 seeded cases.
// 4. reshare (goal shares) always gives a record writePlans accepts and readPlans reads back (so a goal save never says
//    "this browser did not keep it" for a share it made itself).
// Real: the relay route and policy, the payments route and its parser, clientKey on Vercel (VERCEL=1), the plans code.
// Faked: the sponsor's build (every request that passes the policy and its counts is let through, so only the counts are
// under test), Channels (the local fake from setup-relay-server.ts), the network (fetch rejects) and @caracal/tax, which
// may not resolve through the worktree's links.
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextDue, type Goal } from "../src/lib/money/math";
import { EMPTY_PLANS, readPlans, reshare, writePlans } from "../src/lib/money/plans";
import { TOKENS } from "../src/lib/stellar/config";
import { SPLIT_ID, transferArgs } from "./relay-fixtures";
import { fakeSponsorBuild, relayFrom, signedBy } from "./relay-signed-harness";

vi.mock("@caracal/tax", () => ({ DISCLAIMER: "d", estimate: () => ({ status: "refused", reasons: [], disclaimer: "d" }), getRules: () => ({}) }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock("../src/lib/relay/sponsor");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const wallet = (i: number) => StrKey.encodeContract(Buffer.alloc(32, i + 1));

/** A USDC transfer from `w` with the wallet's own entry, in V1 or V2 address credentials. */
function transferAs(w: string, v2: boolean, nonce: string): string {
  const call = new xdr.InvokeContractArgs({ contractAddress: Address.fromString(TOKENS.usdc).toScAddress(), functionName: "transfer", args: transferArgs(w, SPLIT_ID) });
  const creds = new xdr.SorobanAddressCredentials({ address: Address.fromString(w).toScAddress(), nonce: xdr.Int64.fromString(nonce), signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid() });
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: v2 ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(creds) : xdr.SorobanCredentials.sorobanCredentialsAddress(creds),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] }),
  });
  return JSON.stringify({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(call).toXDR("base64"), auth: [entry.toXDR("base64")] });
}

describe("adversary d40: the relay's wallet count", () => {
  it("control: one wallet signing with V1 credentials gets 10 sends a minute from one address, the 11th is refused", async () => {
    fakeSponsorBuild();
    const send = await relayFrom();
    const w = wallet(0);
    signedBy.add(w);
    for (let i = 0; i < 10; i++) expect((await send("198.51.100.1", transferAs(w, false, String(i + 1)))).status, `send ${i + 1}`).toBe(200);
    const over = await send("198.51.100.1", transferAs(w, false, "99"));
    expect(over.status).toBe(429);
    expect(over.error).toContain("Nothing was sent");
  });

  it("alternating V1 and V2 credentials for the same wallet shares one count of 10", async () => {
    fakeSponsorBuild();
    // Let every request that reaches the build through: only the counts are under test.
    vi.doMock("../src/lib/relay/sponsor", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/relay/sponsor")>("../src/lib/relay/sponsor");
      return { ...actual, buildSponsoredTx: async () => ({ ok: true as const, xdr: "AAAA", latestLedger: 1000 }) };
    });
    const send = await relayFrom();
    const w = wallet(1);
    for (let i = 0; i < 10; i++) expect((await send("198.51.100.2", transferAs(w, i % 2 === 1, String(i + 1)))).status, `send ${i + 1}`).toBe(200);
    const over = await send("198.51.100.2", transferAs(w, true, "99"));
    expect(over.status).toBe(429);
    expect(over.error).toContain("Nothing was sent");
    const over2 = await send("198.51.100.2", transferAs(w, false, "98"));
    expect(over2.status).toBe(429);
  });
});

describe("adversary d40: the payments read's wallet count", () => {
  const post = async (ip: string, body: unknown) => {
    const { POST } = await import("../src/app/money/earnings/route");
    const res = await POST(new Request("https://caracal.test/money/earnings", { method: "POST", headers: { "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));
    return { status: res.status, error: ((await res.json()) as { error?: string }).error ?? "" };
  };

  it("another spelling of a wallet's address is refused at the parser and uses up none of its count of 6", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no network")));
    const w = wallet(3);
    const spellings = [w.toLowerCase(), `${w}=`, ` ${w}`, `${w}\n`, `${w.slice(0, 55)}${w[55] === "A" ? "B" : "A"}`];
    for (const s of spellings) expect((await post("198.51.100.3", { wallet: s })).status, JSON.stringify(s)).toBe(400);
    // The wallet itself still gets all 6 (nothing above was counted under it), and the 7th is refused for this wallet.
    for (let i = 0; i < 6; i++) expect((await post("198.51.100.3", { wallet: w })).status, `read ${i + 1}`).toBeLessThan(500);
    const over = await post("198.51.100.3", { wallet: w });
    expect(over.status).toBe(429);
    expect(over.error).toContain("this wallet");
  });
});

describe("adversary d40: money invariants", () => {
  // A small seeded generator so a failure is repeatable.
  const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

  it("nextDue matches a month-by-month model", () => {
    const r = rng(40);
    const naive = (today: string, first: string, months: number): string => {
      const [y0, m0, d] = first.split("-").map(Number) as [number, number, number];
      for (let k = 0; k < 5000; k++) {
        const mm = m0 - 1 + k * months;
        const y = y0 + Math.floor(mm / 12);
        const m = (mm % 12) + 1;
        const s = `${y}-${pad(m)}-${pad(Math.min(d, lastDay(y, m)))}`;
        if (s >= today) return s;
      }
      throw new Error("no date");
    };
    for (let i = 0; i < 20_000; i++) {
      const y0 = 2000 + Math.floor(r() * 40);
      const m0 = 1 + Math.floor(r() * 12);
      const d0 = 1 + Math.floor(r() * lastDay(y0, m0));
      const ty = 2000 + Math.floor(r() * 40);
      const tm = 1 + Math.floor(r() * 12);
      const td = 1 + Math.floor(r() * lastDay(ty, tm));
      const months = [1, 3, 12][Math.floor(r() * 3)]!;
      const first = `${y0}-${pad(m0)}-${pad(d0)}`;
      const today = `${ty}-${pad(tm)}-${pad(td)}`;
      expect(nextDue(today, first, months), `${first} every ${months} from ${today}`).toBe(naive(today, first, months));
    }
  });

  it("reshare always gives goals that add up to 100 and a record that saves and reads back", () => {
    const r = rng(41);
    const mk = (shares: number[]): Goal[] => shares.map((s, i) => ({ id: `g${i}`, name: `G${i}`, target: BigInt(1000 + i), by: "2027-06-30", share: s }));
    const compose = (n: number): number[] => {
      if (n === 1) return [100];
      for (;;) {
        const cuts = Array.from({ length: n - 1 }, () => 1 + Math.floor(r() * 99)).sort((a, b) => a - b);
        const parts = [cuts[0]!, ...cuts.slice(1).map((c, i) => c - cuts[i]!), 100 - cuts[n - 2]!];
        if (parts.every((p) => p >= 1)) return parts;
      }
    };
    for (let t = 0; t < 20_000; t++) {
      const n = 1 + Math.floor(r() * 3);
      const goals = mk(compose(n));
      const i = Math.floor(r() * n);
      const s = [r() * 120 - 10, Math.floor(r() * 101), 10, 90, 5][Math.floor(r() * 5)]!;
      const out = reshare(goals, i, s);
      expect(out.reduce((a, g) => a + g.share, 0), `${JSON.stringify(goals.map((g) => g.share))} goal ${i} to ${s}`).toBe(100);
      expect(out.every((g) => Number.isInteger(g.share) && g.share >= 1)).toBe(true);
      const store = new Map<string, string>();
      const st = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
      expect(writePlans(st, "W", { ...EMPTY_PLANS, goals: out, gi: i })).toBe(true);
      expect(readPlans(st, "W").ok).toBe(true);
    }
  });
});
