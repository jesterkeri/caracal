// Adversary d26 (1): "Clear them and start again" on the Money page writes an empty record over whatever is stored now,
// without looking at it again, so plans another tab saved since this tab read a damaged record are erased.
//
// app/money/page.tsx: when `plans.ok` is false with reason "unreadable", the page offers "Clear them and start again",
// whose onClick confirms and then calls `writePlans(browserStore, who.wallet, EMPTY_PLANS)` and reloads. `plans` is what
// this tab read at load (or at the last storage event). A tab that did not hear a later save (a frozen phone tab, one
// restored from the back/forward cache: the case adversary d25 closed for every other save) still shows the damaged
// message, although another tab has since cleared the damage and the person has saved goals, bills and subscriptions.
// Pressing Clear in that tab replaces the good record with an empty one: the goals, bills and subscriptions are gone, and
// Safe to spend stops holding them back. The confirm text speaks of clearing "the goals, bills and subscriptions saved in
// this browser" that "are damaged", not of erasing a good record.
//
// Promises: lib/money/plans.ts header "A record that cannot be read is reported, never guessed at or silently replaced";
// docs/decisions.md d25 ("a tab that had not heard another tab's save ... erased what that tab added"); task goal 3
// (plans silently overwritten across tabs). A fix reads the stored record again at the press and writes nothing over a
// record that now reads, and passes this test; the control (the record is still the damaged one) still clears it.
//
// Real: MoneyPage (run as a function through the d1 harness), lib/money/plans (writePlans, readPlans). Faked: React's
// useState and useMemo, the useMoney hook (fixed state), today's date, the snackbar hook, the browser store, window.
import { beforeEach, describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { EMPTY_PLANS, readPlans, writePlans, type Plans } from "../src/lib/money/plans";
import { browserStore } from "@/lib/auth/wallet-binding";
import { find, mount, text, type El } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = "CWALLETD26CLEARDAMAGEDPLANSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const KEY = `caracal-money-v1:${WALLET}`;
const store = browserStore as unknown as ReturnType<typeof import("./adversary-d1-harness").memStore>;
const USDC = BigInt(10_000_000);

const saved: Plans = {
  ...EMPTY_PLANS,
  goals: [{ id: "g1", name: "Laptop", target: BigInt(1000) * USDC, by: "2027-06-30", share: 100 }],
  bills: [{ id: "b1", name: "Rent", kobo: BigInt(5_000_000), every: "month", due: "2026-12-01" }],
};

let reloaded = 0;

beforeEach(() => {
  store.m.clear();
  reloaded = 0;
  vi.stubGlobal("window", { location: { hash: "#earnings", reload: () => void reloaded++, replace: () => {}, assign: () => {} }, confirm: () => true });
  // What this tab read at load: a damaged record. The page is drawn from that, whatever is stored by now.
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "loading" },
    earnings: { kind: "loading" },
    plans: { ok: false, reason: "unreadable" },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
});

function pressClear() {
  const out = mount(MoneyPage as (p: unknown) => unknown, {})();
  expect(text(out)).toContain("Your plans could not be read");
  const clear = find(out, (e: El) => e.type === "button" && text(e).includes("Clear them and start again"));
  expect(clear).toBeDefined();
  (clear!.props.onClick as () => void)();
}

describe("adversary d26: Clear on a damaged-plans message does not erase plans that read fine now", () => {
  it("control: the record is still damaged, so Clear empties it and reloads", () => {
    store.setItem(KEY, "{not json");
    pressClear();
    const read = readPlans(store, WALLET);
    expect(read.ok && read.plans.goals.length + read.plans.bills.length).toBe(0);
    expect(reloaded).toBe(1);
  });

  it("another tab has since repaired the record and saved a goal and a bill: Clear leaves them", () => {
    store.setItem(KEY, "{not json");
    // This tab read the damaged record (state.money above). Another tab then cleared the damage and saved good plans.
    expect(writePlans(store, WALLET, saved)).toBe(true);
    pressClear();
    const read = readPlans(store, WALLET);
    expect(read.ok && read.plans.goals.map((g) => g.name)).toEqual(["Laptop"]);
    expect(read.ok && read.plans.bills.map((b) => b.name)).toEqual(["Rent"]);
  });
});
