// Adversary d34: a day on which CBN's list holds two different rates (or a row whose rate cannot be read) is a day CBN
// DID publish for, but Money's payment sheet words it as if CBN had published nothing.
//
// Promise: standing product rule "a page never claims what it does not know" (and docs/decisions.md d21 and d29, which
// split "the list could not be read" from "CBN published none"). lib/money/earnings.ts rateOnOrBefore skips a
// `conflicting` day and carries an earlier day's rate forward, exactly as for a weekend; the sheet (app/money/sheets.tsx
// PayDetail) then says "the latest CBN published on or before that day", which is false when the payment's own day is
// one CBN published twice with different rates; and when every day in the 10 days before is such a day it says "No CBN
// rate was published within 10 days before this payment", which is also false (the list has rows, none readable as one rate).
//
// Real: readEarnings (the route's function) with its rateOnOrBefore, parseNfemTable (the repo's own CBN list reader, fed
// rows in CBN's shape, ratedate "November-25-2026" and weightedAvgRate), paysOf, PayDetail through MoneySheets and the d1
// harness. Faked: the chain read (readSplitPayments returns one payment built with the repo's Payment type, as d21 does),
// React's useState, @caracal/tax.
import { StrKey } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { paysOf } from "../src/lib/money/derive";
import { readEarnings } from "../src/lib/money/earnings";
import { parseNfemTable } from "../src/lib/tax/cbn-rates";
import { EMPTY_PLANS } from "../src/lib/money/plans";
import { componentNamed, mount, text } from "./adversary-d1-harness";

vi.mock("@caracal/tax", () => ({ DISCLAIMER: "", estimate: () => ({}), getRules: () => ({}) }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});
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
          invoiceRef: "INV-34",
          from: "GPAYERD34CONFLICTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        },
      ],
      coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 1000, to: "2026-11-30T09:00:00Z" },
      created: { eventId: "0000000000000000000-0000000001", txHash: "d".repeat(64), ledger: 1, occurredAt: "2026-01-02T00:00:00Z" },
    }),
  };
});

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 34));
const NOW = () => new Date("2026-11-30T10:00:00Z");

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

type Row = { ratedate: string; weightedAvgRate: string };

/** What the payment's sheet says for the payment of 25 Nov, when CBN's list holds `rows`. */
async function sheetWords(rows: Row[]) {
  const table = parseNfemTable(rows);
  const outcome = await readEarnings(WALLET, { chain: {} as never, rateTable: async () => table, now: NOW });
  if (outcome.status !== "ok") throw new Error(`unexpected outcome ${outcome.status}`);
  const pay = paysOf(outcome.payments)[0]!;
  const sheets = MoneySheets({
    open: { kind: "pay", pay },
    onClose: () => {},
    plans: EMPTY_PLANS,
    wallet: WALLET,
    today: "2026-11-30",
    rate: null,
    savePlans: () => true,
    toast: () => {},
    goalPotUnits: BigInt(0),
    goalThisMonthUnits: BigInt(0),
    safeNow: null,
    safeAfterMove: () => null,
  });
  const el = componentNamed(sheets, "PayDetail")!;
  return { pay, said: text(mount(el.type as (p: unknown) => unknown, el.props)()) };
}

describe("adversary d34: the payment sheet and a day CBN listed twice with different rates", () => {
  it("control: a weekend or holiday (no row for the day) is valued at the earlier day and says 'the latest CBN published'", async () => {
    const r = await sheetWords([{ ratedate: "November-24-2026", weightedAvgRate: "1500.00" }]);
    expect(r.pay.kobo).not.toBeNull();
    expect(r.said).toContain("the latest CBN published on or before that day");
  });

  it("control: no row at all within 10 days of the payment: 'published none' is true", async () => {
    const r = await sheetWords([{ ratedate: "January-05-2026", weightedAvgRate: "1500.00" }]);
    expect(r.pay.kobo).toBeNull();
    expect(r.said).toContain("No CBN rate was published within 10 days before this payment");
  });

  it("the payment's own day is listed twice with different rates: the sheet does not say the earlier day's was 'the latest CBN published'", async () => {
    const r = await sheetWords([
      { ratedate: "November-24-2026", weightedAvgRate: "1500.00" },
      { ratedate: "November-25-2026", weightedAvgRate: "1510.00" },
      { ratedate: "November-25-2026", weightedAvgRate: "1520.00" },
    ]);
    // CBN published for 25 Nov, twice; the sheet must not call 24 Nov's rate the latest CBN published on or before it.
    expect(r.said).not.toContain("the latest CBN published on or before that day");
  });

  it("every day near the payment is listed twice with different rates: the sheet does not say CBN published no rate", async () => {
    const r = await sheetWords([
      { ratedate: "November-25-2026", weightedAvgRate: "1510.00" },
      { ratedate: "November-25-2026", weightedAvgRate: "1520.00" },
    ]);
    expect(r.pay.kobo).toBeNull();
    expect(r.said).not.toMatch(/No CBN rate was published/);
  });
});
