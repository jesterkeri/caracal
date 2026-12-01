// Codex design R1 (REVISE):
// P1. Safe to spend counted a missing or outdated tax estimate as zero tax owed. It now stands only on a current
//     estimate: none this browser kept, or one older than a payment (or than the start of a partial history), shows
//     "Needs a tax estimate" and a link to the Tax page. A refused estimate, or one this browser would not keep, also
//     forgets the older one.
// P2. The security questions and the pause were described as protecting the Goal pot, but the Split page moves it
//     without them. The sheet now calls them a pause to think twice in this browser, and says the passkey protects it.
// P2. A month or year was called "read whole" when the history's first instant fell on its first UTC day, so a history
//     starting at 10:00 on the 1st counted as the whole month. The checks now compare the instant with the start of the
//     Lagos day.
// Real: HomePage, MoneyPage and its tabs, the /tax page, lib/money. Faked: React's hooks, the useMoney hook (fixed
// state), today's date, the snackbar hook, the browser's window and storage, and fetch.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import MoneyPage from "../src/app/money/page";
import { lagosDayOf, readsWholeFrom } from "../src/lib/money/derive";
import { shortDay } from "../src/lib/money/format";
import { EMPTY_PLANS, readTaxSeen, taxBasis, writeTaxSeen, type Plans, type TaxSeen } from "../src/lib/money/plans";
import type { EarningPayment } from "../src/lib/money/earnings";
import { all, componentNamed, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, today: "2026-11-30" }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => state.today, useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});
vi.mock("@/lib/auth/wallet-binding", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/wallet-binding")>();
  const { memStore } = await import("./adversary-d1-harness");
  return { ...real, browserStore: memStore() };
});

const WALLET = "CWALLETCODEXDESIGNR1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const pay = (occurredAt: string): EarningPayment => ({
  id: `0000000000000000001-${occurredAt.slice(8, 10)}00000001`,
  txHash: "b".repeat(64),
  date: lagosDayOf(occurredAt),
  occurredAt,
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: "GPAYERCODEXDESIGNR1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  invoiceRef: "INV-R1",
  rate: { rate: "1500.00", day: state.today },
});

function money(o: { taxSeen: TaxSeen | null; payments?: EarningPayment[]; from?: string; complete?: boolean; plans?: Plans }) {
  const rate = { rate: "1500.00", day: state.today };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: { kind: "present", split: "CSPLITR1", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(500) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
    earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITR1", payments: o.payments ?? [], today: rate, coverage: { fromLedger: 1, from: o.from ?? "2026-11-01T00:00:00Z", toLedger: 2, to: `${state.today}T00:00:00Z` }, complete: o.complete ?? true } },
    plans: { ok: true, plans: o.plans ?? EMPTY_PLANS },
    taxSeen: o.taxSeen,
    savePlans: () => true,
    retry: () => {},
  };
}
const home = () => mount(HomePage as (p: unknown) => unknown, {})();
function moneyTab(hash: string, name: string) {
  (globalThis as unknown as { window: unknown }).window = { location: { hash } };
  const page = mount(MoneyPage as (p: unknown) => unknown, {})();
  const tab = componentNamed(page, name)!;
  return text(mount(tab.type as (p: unknown) => unknown, tab.props)());
}

const SEEN = (asOf: string): TaxSeen => ({ totalKobo: BigInt(0), asOf, through: asOf, taxYear: 2026 });

beforeEach(() => {
  state.today = "2026-11-30";
  (globalThis as unknown as { history: unknown }).history = { replaceState: () => {} };
});

describe("Codex design R1 P1: the tax basis Safe to spend stands on", () => {
  const read = (payments: string[], o: { from?: string; complete?: boolean } = {}) => ({ payments: payments.map((occurredAt) => ({ occurredAt })), coverageFrom: o.from ?? "2026-11-01T00:00:00Z", complete: o.complete ?? true });

  it("no estimate kept: none", () => {
    expect(taxBasis(null, read([])).kind).toBe("none");
  });
  it("control: an estimate made after every payment it can see, over a whole history: current", () => {
    expect(taxBasis(SEEN("2026-11-29T12:00:00.000Z"), read(["2026-11-20T10:00:00Z"])).kind).toBe("current");
  });
  it("a payment after the estimate was made: outdated", () => {
    expect(taxBasis(SEEN("2026-11-29T12:00:00.000Z"), read(["2026-11-20T10:00:00Z", "2026-11-29T12:00:01Z"])).kind).toBe("outdated");
  });
  it("a partial history starting after the estimate was made (payments in between cannot be seen): outdated", () => {
    expect(taxBasis(SEEN("2026-11-20T00:00:00.000Z"), read([], { from: "2026-11-23T00:00:00Z", complete: false })).kind).toBe("outdated");
  });
  it("control: a partial history starting before the estimate, with nothing since: current", () => {
    expect(taxBasis(SEEN("2026-11-25T00:00:00.000Z"), read([], { from: "2026-11-23T00:00:00Z", complete: false })).kind).toBe("current");
  });
  it("adversary d18: a record with no 'through' (what it counted) is never current", () => {
    expect(taxBasis({ totalKobo: BigInt(0), asOf: "2026-11-29T12:00:00.000Z", taxYear: 2026 }, read([])).kind).toBe("outdated");
  });
  it("adversary d18: 'through' is kept and read back, and a bad one is dropped", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(writeTaxSeen(store, WALLET, { totalKobo: BigInt(5), asOf: "2026-11-29T12:00:00.000Z", through: "2026-11-29T11:59:30Z", taxYear: 2026 })).toBe(true);
    expect(readTaxSeen(store, WALLET)).toEqual({ totalKobo: BigInt(5), asOf: "2026-11-29T12:00:00.000Z", through: "2026-11-29T11:59:30Z", taxYear: 2026 });
    m.set(`caracal-tax-seen-v1:${WALLET}`, JSON.stringify({ totalKobo: "5", asOf: "2026-11-29T12:00:00.000Z", through: "Nov 29", taxYear: 2026 }));
    expect(readTaxSeen(store, WALLET)?.through).toBeUndefined();
  });
  it("a payment time that cannot be read: outdated, never current", () => {
    expect(taxBasis(SEEN("2026-11-25T00:00:00.000Z"), read(["not a time"])).kind).toBe("outdated");
  });
});

describe("Codex design R1 P1: Home and Money show Safe to spend only on a current estimate", () => {
  const taxLink = (tree: unknown) => all(tree as Parameters<typeof all>[0]).some((e) => e.type === "a" && e.props.href === "/tax");

  it("control: a current estimate: Home shows Safe to spend and no wait", () => {
    money({ taxSeen: SEEN("2026-11-29T12:00:00.000Z"), payments: [pay("2026-11-20T10:00:00Z")] });
    const tree = home();
    expect(text(tree)).not.toContain("Needs a tax estimate");
    expect(all(tree).some((e) => e.props.className === "money-hero num")).toBe(true);
  });

  // Joshua, 1 Dec 23:08 (disclosed change): without a current estimate Home's card shows the Spend pot, not a tax prompt.
  it("no estimate: Home's card shows the Spend pot and no tax prompt", () => {
    money({ taxSeen: null, payments: [pay("2026-11-20T10:00:00Z")] });
    const tree = home();
    expect(text(tree)).not.toContain("Needs a tax estimate");
    expect(all(tree).some((e) => e.props.className === "money-hero num")).toBe(true);
    // Codex release R6 #1: the whole pot is never called Safe to spend.
    expect(text(tree)).toContain("Spend pot balance");
    expect(text(tree)).toContain("are not taken off this balance yet");
  });

  it("new income after the estimate: Home's card shows the Spend pot, not Safe to spend from the older estimate", () => {
    money({ taxSeen: SEEN("2026-11-21T08:00:00.000Z"), payments: [pay("2026-11-20T10:00:00Z"), pay("2026-11-28T10:00:00Z")] });
    const tree = home();
    expect(text(tree)).not.toContain("Needs a tax estimate");
    expect(all(tree).some((e) => e.props.className === "money-hero num")).toBe(true);
    // Codex release R6 #1: the whole pot is never called Safe to spend.
    expect(text(tree)).toContain("Spend pot balance");
    expect(text(tree)).toContain("are not taken off this balance yet");
  });

  it("no estimate: the Spending tab shows the wait, not a figure", () => {
    money({ taxSeen: null, payments: [pay("2026-11-20T10:00:00Z")] });
    const words = moneyTab("#spending", "SpendingTab");
    expect(words).toContain("Needs a tax estimate");
    expect(words).toContain("Safe to spend waits for a tax estimate");
  });

  it("new income after the estimate: the Spending tab shows the wait, not a figure", () => {
    money({ taxSeen: SEEN("2026-11-21T08:00:00.000Z"), payments: [pay("2026-11-28T10:00:00Z")] });
    expect(moneyTab("#spending", "SpendingTab")).toContain("may not count every payment since");
  });

  it("control: a current estimate: the Spending tab shows no wait", () => {
    money({ taxSeen: SEEN("2026-11-29T12:00:00.000Z"), payments: [pay("2026-11-20T10:00:00Z")] });
    expect(moneyTab("#spending", "SpendingTab")).not.toContain("Needs a tax estimate");
  });
});

describe("Codex design R1 P1: the Tax page forgets an estimate a later attempt did not confirm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.doUnmock("react");
    vi.doUnmock("@/lib/supabase/client");
    vi.doUnmock("@/lib/auth/wallet-binding");
    vi.resetModules();
  });

  /** The real /tax page with an older estimate kept, answering the next estimate with `answer`. */
  async function estimateAgain(answer: unknown, opts: { keeps?: boolean; keptAnswers?: boolean } = {}) {
    vi.resetModules();
    const { WALLET: TW } = await import("./adversary-t1-harness");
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
    vi.doUnmock("@/lib/auth/wallet-binding");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    const { KNOWN_WALLETS_KEY } = await import("../src/lib/auth/wallet-binding");
    const old = JSON.stringify({ totalKobo: "123400", asOf: "2026-11-20T09:00:00.000Z", taxYear: 2026 });
    const store = new Map<string, string>([
      [KNOWN_WALLETS_KEY, JSON.stringify({ A: TW })],
      [`caracal-tax-seen-v1:${TW}`, old],
      // Adversary zq1 (disclosed): "changes nothing" holds for unchanged answers, so the control keeps the ones it estimates from.
      ...(opts.keptAnswers ? [[`caracal.taxAnswers.${TW}`, JSON.stringify({ taxYear: 2026, scope: "all", elsewhere: "", rent: "" })] as [string, string]] : []),
    ]);
    const localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (opts.keeps === false && k.startsWith("caracal-tax-seen-v1:")) throw new DOMException("full", "QuotaExceededError");
        store.set(k, v);
      },
      removeItem: (k: string) => void store.delete(k),
    };
    vi.stubGlobal("window", { location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", search: "" }, localStorage });
    vi.stubGlobal("fetch", async () => Response.json(answer));
    const mod = await import("../src/app/tax/page");
    const render = () => {
      at = 0;
      return mod.default() as Parameters<typeof all>[0];
    };
    render();
    first = false;
    effects.forEach((f) => f());
    await new Promise((r) => setTimeout(r, 30));
    const radios = all(render()).filter((e) => e.type === "input" && e.props.type === "radio");
    (radios[0]!.props.onChange as () => void)();
    const button = all(render()).filter((e) => e.type === "button")[0]!;
    await (button.props.onClick as () => Promise<void>)();
    await new Promise((r) => setTimeout(r, 30));
    return readTaxSeen(localStorage, TW);
  }

  it("control: a new estimate replaces the older one", async () => {
    const { runTaxEstimate } = await import("../src/lib/tax/pipeline");
    const { chain, deps, req } = await import("./adversary-t1-harness");
    const outcome = await runTaxEstimate(req, deps(chain([])));
    expect(outcome.status).toBe("ok");
    const seen = await estimateAgain(outcome);
    expect(seen?.asOf).not.toBe("2026-11-20T09:00:00.000Z");
  });

  it("a refused estimate forgets the older one", async () => {
    const { runTaxEstimate } = await import("../src/lib/tax/pipeline");
    const { chain, deps, payment, req } = await import("./adversary-t1-harness");
    const outcome = await runTaxEstimate(req, deps(chain([payment("2026-11-25T21:17:43Z", 10_000_000_000)])));
    expect(outcome.status).toBe("refused");
    expect(await estimateAgain(outcome)).toBeNull();
  });

  it("a new estimate this browser will not keep forgets the older one", async () => {
    const { runTaxEstimate } = await import("../src/lib/tax/pipeline");
    const { chain, deps, req } = await import("./adversary-t1-harness");
    const outcome = await runTaxEstimate(req, deps(chain([])));
    expect(await estimateAgain(outcome, { keeps: false })).toBeNull();
  });

  it("control: a service that could not answer keeps the older one", async () => {
    const seen = await estimateAgain({ error: "The tax service could not be reached." }, { keptAnswers: true });
    expect(seen?.asOf).toBe("2026-11-20T09:00:00.000Z");
  });
});

describe("Codex design R1 P2: the questions and pause are described as what they are", () => {
  const src = readFileSync(new URL("../src/app/money/sheets.tsx", import.meta.url), "utf8");
  it("the Move sheet says the questions are a pause in this browser, the passkey protects the money, and Split can move it", () => {
    expect(src).toContain("a pause to think twice in this browser");
    expect(src).toContain("Your passkey is what protects the money, and the Split page can move it too.");
  });
  it("no text says the questions are needed to move money, or that early withdrawals are paused everywhere", () => {
    expect(src).not.toMatch(/needs your security questions|early withdrawals pause/);
  });
});

describe("Codex design R1 P2: a period is read whole only from the start of its Lagos day", () => {
  it("the instant, not its UTC date", () => {
    expect(readsWholeFrom("2026-11-01T10:00:00Z", "2026-11-01")).toBe(false);
    expect(readsWholeFrom("2026-10-31T23:00:00Z", "2026-11-01")).toBe(true);
    expect(readsWholeFrom("2026-10-31T23:00:01Z", "2026-11-01")).toBe(false);
    expect(readsWholeFrom("not a time", "2026-11-01")).toBe(false);
  });

  it("Savings: a history starting at 10:00 on the 1st says 'saved since 1 Nov', not 'saved this month'", () => {
    state.today = "2026-11-20";
    money({ taxSeen: null, from: "2026-11-01T10:00:00Z", complete: false, plans: { ...EMPTY_PLANS, goals: [{ id: "g1", name: "Laptop", target: U(1000), by: "2027-01-31", share: 100 }], gi: 0 } });
    const words = moneyTab("#savings", "SavingsTab");
    expect(words).toContain(`saved since ${shortDay("2026-11-01")}`);
    expect(words).not.toContain("saved this month");
  });

  it("control: Savings: a history from Lagos midnight on the 1st says 'saved this month'", () => {
    state.today = "2026-11-20";
    money({ taxSeen: null, from: "2026-10-31T23:00:00Z", complete: false, plans: { ...EMPTY_PLANS, goals: [{ id: "g1", name: "Laptop", target: U(1000), by: "2027-01-31", share: 100 }], gi: 0 } });
    expect(moneyTab("#savings", "SavingsTab")).toContain("saved this month");
  });

  it("Earnings: a history starting at 05:00 on 1 Oct does not compare against October as if read whole", () => {
    state.today = "2026-11-20";
    money({ taxSeen: null, from: "2026-10-01T05:00:00Z", complete: false, payments: [pay("2026-11-10T10:00:00Z")] });
    expect(moneyTab("#earnings", "EarningsTab")).toContain("Earlier payments cannot be read yet");
  });

  it("control: Earnings: a history from Lagos midnight on 1 Oct compares against October", () => {
    state.today = "2026-11-20";
    money({ taxSeen: null, from: "2026-09-30T23:00:00Z", complete: false, payments: [pay("2026-11-10T10:00:00Z")] });
    expect(moneyTab("#earnings", "EarningsTab")).not.toContain("Earlier payments cannot be read yet");
  });

  it("Home: a history starting at 10:00 on the 1st says the month's money in is 'since 1 Nov'", () => {
    money({ taxSeen: null, from: "2026-11-01T10:00:00Z", complete: false, payments: [pay("2026-11-20T10:00:00Z")] });
    const words = text(home());
    expect(words).toContain(`since ${shortDay("2026-11-01")}`);
    expect(words).not.toMatch(/this month/i);
  });

  it("the day a partial history is said to start from is its Lagos day", () => {
    money({ taxSeen: null, from: "2026-11-05T23:30:00Z", complete: false, payments: [] });
    const words = text(home());
    expect(words).toContain(`No payments since ${shortDay("2026-11-06")}`);
  });
});
