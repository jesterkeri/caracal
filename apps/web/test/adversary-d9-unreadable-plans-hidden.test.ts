// Adversary d9 (1): when the plans saved in this browser cannot be read, the Money page does not say so, and a press on the
// Earnings tab then replaces the damaged record.
//
// app/money/page.tsx builds `body` first (checking, problem, no-wallet, then `!plans.ok` => "Your plans could not be
// read" with "Clear them and start again"), and afterwards, in `if (ready && loaded) { ... }`, assigns `body` again for
// the normal case (`else if (pots && config && outcome.status === "ok" && who.kind === "ready")`) without looking at
// `plans.ok`. So once the split and the payments are read, the message is thrown away and the Earnings tab is drawn from
// EMPTY_PLANS. d8 "no tabs over unreadable plans" only hid the tab bar (`showTabs`), so the person sees an Earnings
// page that claims no bills ("No bills or subscriptions to cover yet"), cannot reach Savings or Spending, is told nothing,
// and Home sends them there ("The plans saved in this browser could not be read. Open Money to see why.").
// Worse, the tab's "They've stopped" / "Still a client" and a payer's Save call savePlans({ ...EMPTY_PLANS, sources }),
// which writes over the unreadable record with a record holding no goals, bills or subscriptions.
//
// Promises: lib/money/plans.ts header "A record that cannot be read is reported, never guessed at or silently replaced";
// app/money/page.tsx header "a read that fails says so ... and nothing on the page is guessed"; standing rule "a page never
// claims what it does not know"; task goals 3 (plans silently overwritten) and 5 (no way forward, a false statement).
// A fix keeps the plans message (and no Earnings tab) whenever `plans.ok` is false, and passes this test.
//
// Real: MoneyPage (run as a function through the d1 harness) and its tabs' handlers. Faked: React's useState (slot list)
// and useMemo, the useMoney hook (fixed state), today's date, the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { componentNamed, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, saved: [] as unknown[] }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-29", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETD9UNREADABLEPLANSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PAYER = "GPAYERD9UNREADABLEPLANSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const present = { kind: "present", split: "CSPLITD9", ledger: 100, pots: { tax: BigInt(100_000_000), goal: BigInt(200_000_000), spend: BigInt(300_000_000) }, config: { taxBps: 1000, goalBps: 2000 } };
const payment = { id: "0000000000000000001-0000000001", txHash: "a".repeat(64), date: "2026-11-20", occurredAt: "2026-11-20T10:00:00Z", amount: "100.0000000", goal: "20.0000000", tax: "10.0000000", from: PAYER, invoiceRef: "INV-1", rate: { rate: "1500.00", day: "2026-11-20" } };
const read = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD9", payments: [payment], today: { rate: "1500.00", day: "2026-11-29" }, coverage: { from: "2026-11-01T00:00:00Z" }, complete: true } };

function page(split: unknown, plans: unknown) {
  state.saved = [];
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split,
    earnings: read,
    plans,
    taxSeen: null,
    savePlans: (p: unknown) => (state.saved.push(p), true),
    retry: () => {},
  };
  return mount(MoneyPage as (p: unknown) => unknown, {})();
}

const unreadable = { ok: false, reason: "unreadable" };

describe("adversary d9: unreadable plans are reported, and not replaced, once the page has read everything else", () => {
  it("control: while the split is still being read, the page says the plans could not be read", () => {
    const t = text(page({ kind: "loading" }, unreadable));
    expect(t).toContain("Your plans could not be read");
    expect(t).toContain("Clear them and start again");
  });

  it("the split and payments are read: the page still says the plans could not be read", () => {
    const t = text(page({ kind: "read", loaded: present }, unreadable));
    expect(t).toContain("Your plans could not be read");
  });

  it("the split and payments are read: no Earnings tab is drawn from empty plans", () => {
    const tree = page({ kind: "read", loaded: present }, unreadable);
    expect(componentNamed(tree, "EarningsTab")).toBeUndefined();
  });

  it("a press on the Earnings tab does not write plans over the unreadable record", () => {
    const tree = page({ kind: "read", loaded: present }, unreadable);
    const tab = componentNamed(tree, "EarningsTab");
    if (tab) (tab.props.onWatch as (act: string, p: unknown) => void)("end", { from: PAYER, kind: "regular" });
    expect(state.saved).toEqual([]);
  });
});
