// Adversary d8 (3): the mirror of adversary d5 (3). Money and Home read the split twice: the pots from the browser's RPC
// (loadSplit) and the payments from the server's (POST /money/earnings). d5 made "browser read a split, server found
// none" a failed read with Try again. The other disagreement is still told as a fact: the browser's RPC says "absent" (a
// node behind, in the minutes after the split is deployed on /split) while the server's read is status "ok", which the
// server only answers after finding the split contract's code on the network (lib/tax/chain-payments.ts readSplitPayments:
// `no-contract` only when the instance is absent). Both pages test `loaded.kind === "absent"` first and say "No split
// yet ... Set up your split first" (Money) / "Set up your split ... Set it up once" (Home), with a button to /split, to a
// person whose split exists and has just been read by the server.
//
// Promises: decisions row "Adversary d5" (3) "that disagreement is now a failed read with Try again" (two sources that
// disagree are a failed read); standing rule "a page never claims what it does not know"; task goal 5.
// A fix treats `absent` with a server `ok` as a failed read (Try again), like d5's case, and passes this test.
//
// Real: MoneyPage and HomePage (run as functions through the d1 harness). Faked: React's useState (slot list) and
// useMemo, the useMoney hook (fixed state: the two reads disagree), today's date, and the snackbar hook.
import { describe, expect, it, vi } from "vitest";
import HomePage from "../src/app/home/page";
import MoneyPage from "../src/app/money/page";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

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

const WALLET = "CWALLETD8SERVERREADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const absent = { kind: "absent" as const, split: "CSPLITD8", ledger: 100 };
const serverOk = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD8", payments: [], today: { rate: "1500.00", day: "2026-11-29" }, coverage: { from: "2026-11-01T00:00:00Z" }, complete: true } };
const serverNoContract = { kind: "read", outcome: { status: "no-contract", splitContract: "CSPLITD8", message: "Caracal found no split contract for this wallet on Stellar testnet, so there are no payments to show." } };
const money = (loaded: unknown, earnings: unknown) => ({
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded },
  earnings,
  plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
});

function shown(page: (p: unknown) => unknown, loaded: unknown, earnings: unknown) {
  state.money = money(loaded, earnings);
  return text(mount(page as (p: unknown) => unknown, {})());
}

describe("adversary d8: the pages do not say there is no split when the server read one", () => {
  it("control: both reads agree there is no split, and both pages say so", () => {
    expect(shown(MoneyPage as never, absent, serverNoContract)).toContain("No split yet");
    expect(shown(HomePage as never, absent, serverNoContract)).toContain("Set up your split");
  });

  it("Money: the browser says absent, the server read the split (ok), so it is not 'No split yet'", () => {
    expect(shown(MoneyPage as never, absent, serverOk)).not.toContain("No split yet");
  });

  it("Home: the browser says absent, the server read the split (ok), so it is not 'Set up your split'", () => {
    expect(shown(HomePage as never, absent, serverOk)).not.toContain("Set up your split");
  });
});
