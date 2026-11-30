// Adversary d18: Safe to spend calls a tax estimate "current" although a payment that closed after the newest ledger the
// estimate read, and before the estimate's own clock time, was never counted in it.
//
// Promise: docs/decisions.md 2026-11-30 "Codex design R1" P1: "Safe to spend ... now stands only on a current estimate
// (lib/money/plans.ts taxBasis): none kept, an estimate older than any payment Caracal can see ... shows 'Needs a tax
// estimate'". lib/money/plans.ts taxWaitText: an estimate that "may not count every payment since" makes Safe to spend
// wait. Standing rule: a page never claims what it does not know.
//
// The Tax page keeps `context.asOf` (the server's clock when it finished) and taxBasis compares each payment's ledger
// close time with it (lib/money/plans.ts taxBasis, `Date.parse(p.occurredAt) <= at`). But the estimate only holds the
// payments up to `context.coverage.to`, the close time of the newest ledger the RPC returned (lib/tax/chain-payments.ts
// finish(), lib/tax/pipeline.ts runTaxEstimate), which is always earlier than asOf: by the RPC's lag (the pipeline
// accepts up to an hour, staleAfterHours: 1) plus the time the CBN list and the engine take. A payment closing in
// that gap is in no estimate and is "not after" asOf, so Money counts the estimate as current and holds back no tax
// for it.
//
// Real: the /tax page and its step bar, lib/money/plans.ts, and the real tax pipeline answering a payment read
// built with the repo's own encoder (adversary-t1-harness.ts). Faked: React's state and effects, the browser's window
// and storage, and fetch (it returns what the real pipeline answered).
import { afterEach, describe, expect, it, vi } from "vitest";
import { readTaxSeen, taxBasis } from "../src/lib/money/plans";
import { runTaxEstimate } from "../src/lib/tax/pipeline";
import { KNOWN_WALLETS_KEY } from "../src/lib/auth/wallet-binding";
import { WALLET, chain, deps, payment, req } from "./adversary-t1-harness";
import { all } from "./adversary-d1-harness";

// @caracal/tax does not resolve through the node_modules links: it is served from the workspace's own source.
vi.mock("@caracal/tax", () => import("../../../packages/tax/src/index"));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.resetModules();
});

/** The real /tax page, answering its Estimate request with `answer`; returns the estimate it kept for Money. */
async function estimateKept(answer: unknown) {
  const states = new Map<number, unknown>();
  let at = 0;
  let first = true;
  const effects: (() => unknown)[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return {
      ...actual,
      default: actual,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
      useState: (init: unknown) => {
        const i = at++;
        if (!states.has(i)) states.set(i, init);
        return [states.get(i), (v: unknown) => void states.set(i, typeof v === "function" ? (v as (p: unknown) => unknown)(states.get(i)) : v)];
      },
      useEffect: (fn: () => unknown) => {
        if (first) effects.push(fn);
      },
    };
  });
  const auth = {
    getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }),
    getSession: async () => ({ data: { session: {} } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const store = new Map<string, string>([[KNOWN_WALLETS_KEY, JSON.stringify({ A: WALLET })]]);
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  vi.stubGlobal("window", { location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", search: "" }, localStorage });
  vi.stubGlobal("fetch", async () => Response.json(answer));
  const mod = await import("../src/app/tax/page");
  const render = () => {
    at = 0;
    return mod.default();
  };
  render();
  first = false;
  effects.forEach((f) => f());
  // The page has found the wallet once a radio is drawn: wait for that, then answer the income question and press Estimate.
  for (let i = 0; i < 200 && !all(render()).some((e) => e.type === "input" && e.props.type === "radio"); i++) await new Promise((r) => setTimeout(r, 10));
  const radios = all(render()).filter((e) => e.type === "input" && e.props.type === "radio");
  (radios[0]!.props.onChange as () => void)();
  const button = all(render()).filter((e) => e.type === "button")[0]!;
  await (button.props.onClick as () => Promise<void>)();
  for (let i = 0; i < 200 && readTaxSeen(localStorage, WALLET) === null; i++) await new Promise((r) => setTimeout(r, 10));
  return readTaxSeen(localStorage, WALLET);
}

describe("adversary d18: an estimate is 'current' over a payment it never counted", () => {
  // One payment the estimate read and the person answered "income" for (25 Nov, before the newest ledger it read).
  const counted = payment("2026-11-25T21:17:43Z", 10_000_000_000);
  // The pipeline's clock (adversary-t1-harness NOW) is 15:00:00Z and the newest ledger it read closed at 14:59:30Z.
  // A payment closing at 14:59:45Z is in a later ledger than the estimate read, yet before the estimate's own time.
  const unseen = "2026-11-27T14:59:45Z";

  async function kept() {
    const outcome = await runTaxEstimate({ ...req, classifications: { [counted.event.id]: "income" } }, deps(chain([counted])));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") throw new Error("no estimate");
    const seen = await estimateKept(outcome);
    expect(seen).not.toBeNull();
    return { seen: seen!, coverage: outcome.context.coverage };
  }

  const read = (times: string[], coverageFrom: string) => ({ payments: times.map((occurredAt) => ({ occurredAt })), coverageFrom, complete: false });

  it("control: a payment the estimate counted leaves it current", async () => {
    const { seen, coverage } = await kept();
    expect(taxBasis(seen, read([counted.event.ledgerClosedAt], coverage.from)).kind).toBe("current");
  });

  it("control: a payment that closed after the estimate's own time makes it outdated", async () => {
    const { seen, coverage } = await kept();
    expect(taxBasis(seen, read([counted.event.ledgerClosedAt, "2026-11-27T15:00:01Z"], coverage.from)).kind).toBe("outdated");
  });

  it("a payment that closed after the newest ledger the estimate read, but before its clock time, makes it outdated", async () => {
    const { seen, coverage } = await kept();
    // The estimate's newest ledger closed before this payment: the estimate does not hold it.
    expect(Date.parse(coverage.to)).toBeLessThan(Date.parse(unseen));
    expect(Date.parse(unseen)).toBeLessThan(Date.parse(seen.asOf));
    expect(taxBasis(seen, read([counted.event.ledgerClosedAt, unseen], coverage.from)).kind).toBe("outdated");
  });
});
