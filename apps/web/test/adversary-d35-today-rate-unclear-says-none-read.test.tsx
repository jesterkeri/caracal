// Adversary d35: Spending and Home say "No CBN rate could be read for the last 10 days" on a day CBN's list DOES hold
// readable rates for the days before, because today's own day is one CBN listed with no single readable rate.
//
// Since d34, lib/money/earnings.ts rateLookup stops at a day CBN's list holds twice with different rates (or with a row
// whose rate cannot be read), and `readEarnings` gives `today: null` for it ("Today's rate for the Spending card uses
// the same lookup, so such a day leaves it unshown rather than taking an earlier one", docs/decisions.md d34). The
// payment sheet and the Earnings hero were reworded for that cause (rateUnclear). The two places that show the missing
// TODAY rate were not: app/money/spending-tab.tsx (the Safe to spend hero's line) and app/home/page.tsx (its hero's line)
// still say "No CBN rate could be read for the last 10 days, so naira amounts cannot be worked out." The list was read,
// and 29 Nov's rate in it is perfectly readable, so for the last 10 days that is false: the cause is that today's day
// holds no single readable rate.
//
// Promise: standing product rule "a page never claims what it does not know" and docs/decisions.md d21, d29 and d34
// (each cause of "no rate" gets its own words, and a day CBN listed unclearly is not called "none could be read").
// Any fix that words this cause for itself, or says nothing false, passes; the control (a clear rate for today) passes.
//
// Real: readEarnings (the payments route's own function) with parseNfemTable (the repo's CBN list reader, fed rows in
// CBN's shape), MoneyPage (Spending tab) and HomePage rendered to static markup, SpendingTab, lib/money. Faked: the
// chain read (readSplitPayments answers one payment built with the repo's Payment type, as d34 does), the hook that
// reads the account and chain (useMoney), the clock (useLagosToday) and @caracal/tax (it does not resolve through the
// worktree's links).
import { StrKey } from "@stellar/stellar-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readEarnings, rateOnOrBefore, type EarningsOutcome } from "../src/lib/money/earnings";
import { parseNfemTable, RateSourceError } from "../src/lib/tax/cbn-rates";

vi.mock("@caracal/tax", () => ({ DISCLAIMER: "", estimate: () => ({}), getRules: () => ({}) }));

const held = vi.hoisted(() => ({ outcome: null as unknown, wallet: "" }));

vi.mock("../src/lib/money/use-money", () => ({
  useMoney: () => ({
    who: { kind: "ready", account: { id: "user-d35", email: "d35@example.test" }, wallet: held.wallet },
    split: {
      kind: "read",
      loaded: {
        kind: "present",
        split: "CSPLITD35",
        pots: { tax: BigInt(0), goal: BigInt(0), spend: BigInt(1_000) * BigInt(10_000_000) },
        config: { owner: held.wallet, token: "CTOKEN", taxBps: 1000, goalBps: 1500 },
        ledger: 1000,
      },
    },
    earnings: { kind: "read", outcome: held.outcome },
    plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  }),
}));
vi.mock("../src/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good afternoon" }));
vi.mock("../src/lib/tax/chain-payments", async (orig) => {
  const real = await orig<typeof import("../src/lib/tax/chain-payments")>();
  return {
    ...real,
    readSplitPayments: async () => ({
      kind: "read",
      payments: [
        {
          eventId: "0000000000000000001-0000000001",
          txHash: "c".repeat(64),
          ledger: 1000,
          occurredAt: "2026-11-25T10:00:00Z",
          units: BigInt(1_000_000_000),
          goalUnits: BigInt(200_000_000),
          taxUnits: BigInt(100_000_000),
          invoiceRef: "INV-35",
          from: "GPAYERD35AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        },
      ],
      coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 1000, to: "2026-11-30T09:00:00Z" },
      created: { eventId: "0000000000000000000-0000000001", txHash: "d".repeat(64), ledger: 1, occurredAt: "2026-01-02T00:00:00Z" },
    }),
  };
});

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 35));
const NOW = () => new Date("2026-11-30T10:00:00Z");
const words = (html: string) => html.replace(/<[^>]*>/g, "");
const CLAIM = "No CBN rate could be read for the last 10 days";

type Row = { ratedate: string; weightedAvgRate: string };

beforeEach(() => {
  held.wallet = WALLET;
  // MoneyPage opens the tab named by the address's hash.
  (globalThis as unknown as { window: unknown }).window = { location: { hash: "#spending", assign: () => {} } };
});

/** What readEarnings (the payments route's function) answers for a CBN list holding `rows`. */
async function outcomeFor(rows: Row[] | "unreadable"): Promise<Extract<EarningsOutcome, { status: "ok" }>> {
  const rateTable = rows === "unreadable" ? async () => Promise.reject(new RateSourceError("The CBN rate list could not be read.")) : async () => parseNfemTable(rows);
  const outcome = await readEarnings(WALLET, { chain: {} as never, rateTable, now: NOW });
  if (outcome.status !== "ok") throw new Error(`unexpected outcome ${outcome.status}`);
  return outcome;
}

async function moneySpendingWords(outcome: EarningsOutcome): Promise<string> {
  held.outcome = outcome;
  const { default: MoneyPage } = await import("../src/app/money/page");
  return words(renderToStaticMarkup(<MoneyPage />));
}

async function homeWords(outcome: EarningsOutcome): Promise<string> {
  held.outcome = outcome;
  const { default: HomePage } = await import("../src/app/home/page");
  return words(renderToStaticMarkup(<HomePage />));
}

const TODAY_TWICE: Row[] = [
  { ratedate: "November-27-2026", weightedAvgRate: "1500.00" },
  { ratedate: "November-29-2026", weightedAvgRate: "1505.50" },
  { ratedate: "November-30-2026", weightedAvgRate: "1510.00" },
  { ratedate: "November-30-2026", weightedAvgRate: "1520.00" },
];

describe("adversary d35: the missing TODAY rate is named for the cause it has", () => {
  it("control: a clear rate for today gives Safe to spend a rate, and neither page claims none could be read", async () => {
    const outcome = await outcomeFor([
      { ratedate: "November-29-2026", weightedAvgRate: "1505.50" },
      { ratedate: "November-30-2026", weightedAvgRate: "1510.00" },
    ]);
    expect(outcome.today).toEqual({ rate: "1510.00", day: "2026-11-30" });
    const spending = await moneySpendingWords(outcome);
    expect(spending).toContain("Needs a tax estimate");
    expect(spending).not.toContain(CLAIM);
    expect(await homeWords(outcome)).not.toContain(CLAIM);
  });

  it("premise: today's day is listed twice with different rates, so today has no rate, yet 29 Nov's rate is readable in the same list", async () => {
    const table = parseNfemTable(TODAY_TWICE);
    expect(rateOnOrBefore(table, "2026-11-29")).toEqual({ rate: "1505.50", day: "2026-11-29" });
    const outcome = await outcomeFor(TODAY_TWICE);
    expect(outcome.today).toBeNull();
  });

  it("the Spending tab does not say no rate could be read for the last 10 days when 29 Nov's rate was read", async () => {
    const spending = await moneySpendingWords(await outcomeFor(TODAY_TWICE));
    expect(spending).toContain("Safe to spend"); // the hero is on screen
    expect(spending).not.toContain(CLAIM);
  });

  it("the Home hero does not say no rate could be read for the last 10 days when 29 Nov's rate was read", async () => {
    const home = await homeWords(await outcomeFor(TODAY_TWICE));
    expect(home).toContain("Safe to spend"); // the hero is on screen
    expect(home).not.toContain(CLAIM);
  });
});

// Kept so a reader can see the claim IS true when the list could not be read at all (the case the words were written for).
describe("adversary d35: the words are right for an unreadable list", () => {
  it("control: with no list the Spending tab says no rate could be read", async () => {
    const outcome = await outcomeFor("unreadable");
    expect(outcome.today).toBeNull();
    expect(await moneySpendingWords(outcome)).toContain(CLAIM);
  });
});
