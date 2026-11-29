// Adversary d5 (3): Money and Home read the split twice, from two places: the pots and settings straight from the network
// in the browser (loadSplit), and the payments from the server's own RPC (POST /money/earnings). When the browser reads
// the split (present, with its pots) but the server's read answers "no-contract" (its RPC is a node behind, as happens in
// the first minutes after the split is deployed on /split), both
// pages test `loaded.kind === "absent" || outcome.status === "no-contract"` first and say "No split yet ... Set up your
// split first" (Money) or "Set up your split ... Set it up once" (Home) with a button to /split, to a person whose split
// exists and holds money.
//
// Promises: app/money/page.tsx header, "a page never claims what it does not know" (standing product rule) and "a read
// that fails says so, with Try again, and nothing on the page is guessed"; two sources that disagree are a failed read to
// say so, not a statement that the split does not exist.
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

const WALLET = "CWALLETD5NOSPLITYETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const present = {
  kind: "present" as const,
  split: "CSPLITD5",
  ledger: 100,
  pots: { tax: BigInt(10_000_000), goal: BigInt(20_000_000), spend: BigInt(70_000_000) },
  config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 },
};
const noContract = { kind: "read", outcome: { status: "no-contract", splitContract: "CSPLITD5", message: "Caracal found no split contract for this wallet on Stellar testnet, so there are no payments to show." } };
const noContractOk = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITD5", payments: [], today: { rate: "1500.00", day: "2026-11-29" }, coverage: { from: "2026-11-01T00:00:00Z" }, complete: true } };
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

describe("adversary d5: the pages do not say there is no split when the browser read one", () => {
  it("control: a split that really is absent says so (Money and Home)", () => {
    const absent = { kind: "absent" as const, split: "CSPLITD5", ledger: 100 };
    expect(shown(MoneyPage as never, absent, noContract)).toContain("No split yet");
    expect(shown(HomePage as never, absent, noContract)).toContain("Set up your split");
  });

  it("control: a present split with an ok payments read shows its figures, not a setup card", () => {
    expect(shown(MoneyPage as never, present, noContractOk)).not.toContain("No split yet");
    expect(shown(HomePage as never, present, noContractOk)).not.toContain("Set up your split");
  });

  it("Money: a split the browser read, with the server's payments read saying no-contract, is not 'No split yet'", () => {
    const words = shown(MoneyPage as never, present, noContract);
    expect(words).not.toContain("No split yet");
  });

  it("Home: a split the browser read, with the server's payments read saying no-contract, is not 'Set up your split'", () => {
    const words = shown(HomePage as never, present, noContract);
    expect(words).not.toContain("Set up your split");
  });
});
