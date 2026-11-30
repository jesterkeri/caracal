// Adversary i47. Goal 1: a second invoice is opened while an earlier opening may still land, in any interleaving of
// tabs, clocks, storage faults and network answers.
//
// Promise (docs/decisions.md i32, i34, Codex invoices R9 to R12; page.tsx reserveOpening and holdForSend): Create sends
// nothing while an opening this browser sent, whose answer is not known, may still land, that is until the network is
// past its last ledger (opens_by_ledger). Judged on the network's own ledger, never the device clock.
//
// Model check (seeded, so a failure replays). Up to four tabs of the real invoices page share one localStorage (with
// single reads and writes that throw, or writes silently dropped), one Web Locks manager and one network. The list shown
// is always empty (the worst stale list). Each step presses Create in a tab, settles a pending send (done, unknown,
// not-sent or failed), moves the network on, jumps the device clock either way, or closes a tab (its send stays
// unresolved, as a closed page's would). The invariant is checked at every createInvoice call: no earlier call that is
// still unresolved, or resolved as unknown, may still land (its last ledger is not below the network's ledger).
//
// Real: src/app/invoices/page.tsx, src/lib/invoices/*, the repo's shared test Web Locks. Faked: React state, network,
// the chain write, the wallet kit's load, localStorage (a Map with injected faults), the clock.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const KEYS = ["caracal.invoiceOpeningUnknown", "caracal.invoiceOpeningBy"];
const stats = { sent: 0, overlapping: 0 };

type El = { props?: { children?: unknown; onSubmit?: (e: { preventDefault(): void }) => unknown } };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
function submit(node: unknown): () => Promise<unknown> {
  let found: (() => Promise<unknown>) | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onSubmit === "function") found = async () => el.props!.onSubmit!({ preventDefault() {} });
  });
  if (!found) throw new Error("no form");
  return found;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/supabase/client", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding"]) vi.doUnmock(m);
  vi.resetModules();
});

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Outcome = { kind: "done"; hash: string } | { kind: "unknown"; message: string } | { kind: "not-sent"; message: string } | { kind: "failed"; message: string };
type Call = { tab: number; ref: string; opensBy: number; state: "pending" | "done" | "unknown" | "not-sent" | "failed"; settle: (o: Outcome) => void };

function world(rand: () => number, faults: boolean) {
  const kept = new Map<string, string>();
  const w = { tip: 1000, clock: 0, calls: [] as Call[], violations: [] as string[], dead: new Set<number>() };
  // Faults: the next single operation on a key throws, or (a write) is silently dropped.
  const fail = new Map<string, "get" | "set" | "drop">();
  const localStorage = {
    getItem: (k: string) => {
      if (faults && fail.get(k) === "get") {
        fail.delete(k);
        throw new Error("storage read refused");
      }
      return kept.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      const f = fail.get(k);
      if (faults && f === "set") {
        fail.delete(k);
        throw new Error("storage write refused");
      }
      if (faults && f === "drop") {
        fail.delete(k);
        return;
      }
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage, addEventListener() {}, removeEventListener() {} });
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + w.clock);
  return { w, kept, fail, rand };
}

async function tab(env: ReturnType<typeof world>, id: number) {
  const { w } = env;
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    const states: unknown[] = [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [] }, "10", "Ada Ltd", "Logo"];
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [at < states.length ? states[at] : init, () => {}];
      },
      useEffect: () => {},
    };
  });
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      createInvoice: (_kit: unknown, _split: string, ref: string, _amount: bigint, opensBy: number) => {
        for (const c of w.calls) {
          if (c.state === "pending" || c.state === "unknown") stats.overlapping++;
          if ((c.state === "pending" || c.state === "unknown") && c.opensBy >= w.tip) {
            w.violations.push(`tab ${id} sent ${ref.slice(0, 6)} (network ${w.tip}) while tab ${c.tab}'s ${c.ref.slice(0, 6)} (last ledger ${c.opensBy}, ${c.state}) may still land`);
          }
        }
        return new Promise<Outcome>((resolve) => {
          const call: Call = {
            tab: id,
            ref,
            opensBy,
            state: "pending",
            settle: (o) => {
              call.state = o.kind;
              resolve(o);
            },
          };
          w.calls.push(call);
        });
      },
    };
  });
  vi.doMock("@/lib/invoices/details", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/details")>("../src/lib/invoices/details");
    return { ...actual, listDetails: async () => [], saveDetails: async () => {}, deleteDetails: async () => {} };
  });
  vi.doMock("@/lib/invoices/rows", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/rows")>("../src/lib/invoices/rows");
    return { ...actual, loadRows: async () => [] };
  });
  vi.doMock("@/lib/auth/wallet-binding", () => ({ browserStore: {}, mayRestoreWallet: async () => true }));
  const auth = { getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }), getSession: async () => ({ data: { session: {} } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({
    HTTPS_RPC_REQUIRED: "https required",
    getKit: async () => ({ rpc: { getLatestLedger: async () => ({ sequence: w.tip }) }, connectWallet: async () => ({ contractId: WALLET }) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const mod = await import("../src/app/invoices/page");
  return { press: submit(mod.default()) };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function run(seed: number, faults: boolean): Promise<string[]> {
  const rand = prng(seed);
  const env = world(rand, faults);
  const { w, fail } = env;
  const tabs: { id: number; press: () => Promise<unknown>; busy: boolean }[] = [];
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  for (let step = 0; step < 40; step++) {
    const r = rand();
    if (r < 0.1 && tabs.length < 4) {
      const id = tabs.length;
      const t = await tab(env, id);
      tabs.push({ id, press: t.press, busy: false });
    } else if (r < 0.4) {
      const live = tabs.filter((t) => !w.dead.has(t.id) && !t.busy);
      if (live.length > 0) {
        const t = pick(live);
        t.busy = true;
        void t.press().finally(() => (t.busy = false));
      }
    } else if (r < 0.62) {
      const pending = w.calls.filter((c) => c.state === "pending" && !w.dead.has(c.tab));
      if (pending.length > 0) {
        const c = pick(pending);
        const k = rand();
        c.settle(k < 0.3 ? { kind: "done", hash: "c".repeat(64) } : k < 0.65 ? { kind: "unknown", message: "lost" } : k < 0.85 ? { kind: "not-sent", message: "closed" } : { kind: "failed", message: "x" });
      }
    } else if (r < 0.77) {
      w.tip += 1 + Math.floor(rand() * (rand() < 0.5 ? 12 : 70));
    } else if (r < 0.87) {
      w.clock += Math.floor((rand() - 0.3) * 12 * 60_000);
    } else if (r < 0.92) {
      const live = tabs.filter((t) => !w.dead.has(t.id));
      if (live.length > 0) w.dead.add(pick(live).id);
    } else {
      fail.set(pick(KEYS), pick(["get", "set", "drop"] as const));
    }
    await sleep(Math.floor(rand() * 14));
  }
  await sleep(60);
  stats.sent += w.calls.length;
  return w.violations;
}

describe("adversary i47: a second opening is never sent while an earlier one may still land", () => {
  it("without storage faults (seeded runs over four tabs)", async () => {
    for (let seed = 1; seed <= 50; seed++) {
      const v = await run(seed, false);
      expect(v, `seed ${seed}`).toEqual([]);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }, 120_000);

  it("control: the model does send openings (a run sends more than one in all)", () => {
    console.log("openings sent", stats.sent, "sent with an earlier opening unresolved or unknown", stats.overlapping);
    expect(stats.sent).toBeGreaterThan(20);
  });

  it("with storage reads that throw and writes that throw or are dropped", async () => {
    for (let seed = 1; seed <= 50; seed++) {
      const v = await run(seed, true);
      expect(v, `seed ${seed}`).toEqual([]);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }, 120_000);
});
