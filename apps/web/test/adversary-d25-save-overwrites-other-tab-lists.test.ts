// Adversary d25 (1): a tab that has not yet read another tab's change to the plans saves its whole old copy over it.
//
// Tab A (Money, open) holds the plans it read: one bill, "Rent". Tab B, the same browser and wallet, adds a subscription,
// "Figma", and saves. Tab A's copy follows only when the storage event reaches it (use-money.ts: "Plans changed in
// another tab are read again here"). A phone tab that was frozen or restored from the back/forward cache while tab B
// worked gets no such event, so it still shows one bill. Tab A then adds a second bill. The sheet saves only the bills
// list, but use-money.ts's savePlans writes the whole record from tab A's copy ({ ...x.plans, bills }), and writePlans
// (plans.ts) writes what it is given without looking at what the browser holds now. "Figma" is gone from the saved
// plans, with no refusal and no word, and Safe to spend stops holding back for it.
//
// d23 made the sheets refuse a save over another tab's change to the SAME item; nothing guards the rest of the record
// (the other lists, the goal shown, the payers' kinds), and nothing compares what is stored with what the tab opened.
//
// Promises: pass goal 3 "Plans are lost, half read, read as someone else's, or silently overwritten (including across
// tabs sharing localStorage...)"; plans.ts header "A record that cannot be read is reported, never guessed at or
// silently replaced" and "Saves the plans and reads them back. False when this browser did not keep them exactly."
//
// Real: the useMoney hook (its savePlans), BillForm (through MoneySheets), lib/money/plans. Faked: React's useState and
// useEffect (a slot list and an effect that runs when its inputs change), the browser store (in memory), the sign-in,
// the wallet restore, the network reads (the split is "none yet", the payments read is "unavailable"), window.
// The "frozen tab" is the store written directly with no storage event; the control delivers the event.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { EMPTY_PLANS, readPlans, writePlans, type Plans } from "../src/lib/money/plans";
import { useMoney } from "../src/lib/money/use-money";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { change, componentNamed, find, mount, submit, type El } from "./adversary-d1-harness";

const fx = vi.hoisted(() => ({
  at: 0,
  deps: [] as (unknown[] | undefined)[],
  listeners: [] as ((e: { key: string | null }) => void)[],
  wallet: "CWALLETD25SAVEOVERWRITESAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
}));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return {
    ...real,
    useState: fakeUseState,
    useCallback: <T,>(f: T) => f,
    // Runs the effect on the first render and again whenever its inputs changed, as React does.
    useEffect: (f: () => unknown, deps?: unknown[]) => {
      const i = fx.at++;
      const prev = fx.deps[i];
      const same = prev !== undefined && deps !== undefined && prev.length === deps.length && deps.every((d, k) => Object.is(d, prev[k]));
      if (same) return;
      fx.deps[i] = deps;
      f();
    },
  };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});
vi.mock("@/lib/auth/account", () => ({ followAccount: () => () => {} }));
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: {} }) }));
vi.mock("@/lib/supabase/env", () => ({ supabaseEnvOrNull: () => ({ url: "https://example.invalid", key: "k" }) }));
vi.mock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: async () => ({ rpc: {} }) }));
vi.mock("@/lib/split/restore", () => ({ restoreWallet: async () => ({ kind: "wallet", account: { id: "acct-d25", email: "d25@example.invalid" }, wallet: fx.wallet }) }));
vi.mock("@/lib/split/actions", () => ({ loadSplit: async () => ({ kind: "absent", split: "", ledger: null }) }));

const WALLET = fx.wallet;
const KEY = `caracal-money-v1:${WALLET}`;
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const USDC = BigInt(10_000_000);
const TODAY = "2026-11-30";

const rent = { id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month" as const, due: "2026-12-01" };
const tabA: Plans = { ...EMPTY_PLANS, bills: [rent] };
const figma = { id: "s1", name: "Figma", cur: "usd" as const, amount: BigInt(120) * USDC, every: "month" as const, renew: "2026-12-05" };
const tabB: Plans = { ...tabA, subs: [figma] };

beforeEach(() => {
  store.m.clear();
  fx.deps.length = 0;
  fx.listeners.length = 0;
  vi.stubGlobal("window", { location: { replace: () => {}, assign: () => {} }, addEventListener: (_t: string, f: (e: { key: string | null }) => void) => fx.listeners.push(f), removeEventListener: () => {} });
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ status: "unavailable", message: "not read in this test" }), { status: 200 }));
});

/** Money's hook with the Add a bill sheet drawn from its plans and its savePlans, as the page hands them over. */
function openApp() {
  const render = mount(() => {
    fx.at = 0;
    const m = useMoney();
    const sheets = MoneySheets({
      open: { kind: "bill", id: null },
      onClose: () => {},
      plans: m.plans.ok ? m.plans.plans : EMPTY_PLANS,
      wallet: WALLET,
      today: TODAY,
      rate: { rate: "1500.00", day: TODAY },
      savePlans: m.savePlans,
      toast: () => {},
      goalThisMonthUnits: BigInt(0),
      goalPotUnits: BigInt(0),
      safeNow: null,
      safeAfterMove: () => null,
    });
    const el = componentNamed(sheets, "BillForm")!;
    return { m, form: (el.type as (p: unknown) => unknown)(el.props) };
  }, {});
  return render as () => { m: ReturnType<typeof useMoney>; form: unknown };
}

async function ready(render: ReturnType<typeof openApp>) {
  // The hook has read the plans and the network answers by the time the split read is in.
  await vi.waitFor(() => expect(render().m.split.kind).toBe("read"));
  render();
}

/** Types "Gym" at 20,000 and presses Add bill. */
async function addGymBill(render: ReturnType<typeof openApp>) {
  let tree = render().form;
  (find(tree, (e: El) => e.props.id === "b-amt")!.props.onChange as (v: string) => void)("20000");
  (find(tree, (e: El) => e.type === "input" && e.props.className === "input" && e.props.type === undefined)!.props.onChange as (e: unknown) => void)(change("Gym"));
  tree = render().form;
  await (find(tree, (e: El) => e.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)(submit());
}

describe("adversary d25: adding a bill in a tab that missed another tab's change does not erase that change", () => {
  it("control: when the storage event reaches the tab, the new bill is added and the other tab's subscription stays", async () => {
    expect(writePlans(store, WALLET, tabA)).toBe(true);
    const render = openApp();
    await ready(render);
    const opened = render().m.plans;
    expect(opened.ok && opened.plans.bills.length).toBe(1);
    // Tab B saves "Figma", and the storage event reaches this tab.
    expect(writePlans(store, WALLET, tabB)).toBe(true);
    fx.listeners.forEach((f) => f({ key: KEY }));
    render();
    await addGymBill(render);
    const read = readPlans(store, WALLET);
    expect(read.ok && read.plans.subs.map((s) => s.name)).toEqual(["Figma"]);
    expect(read.ok && read.plans.bills.map((b) => b.name)).toEqual(["Rent", "Gym"]);
  });

  it("the tab never got the event (frozen, or restored from the back/forward cache): the other tab's subscription is still in the saved plans", async () => {
    expect(writePlans(store, WALLET, tabA)).toBe(true);
    const render = openApp();
    await ready(render);
    // Tab B saves "Figma"; no storage event is delivered here.
    expect(writePlans(store, WALLET, tabB)).toBe(true);
    expect(store.m.get(KEY)).toContain("Figma");
    await addGymBill(render);
    const read = readPlans(store, WALLET);
    // Either the save is refused (the stored plans stay as tab B left them) or it keeps what tab B saved: "Figma" must survive.
    expect(read.ok && read.plans.subs.map((s) => s.name)).toEqual(["Figma"]);
  });
});
