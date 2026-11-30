// Adversary d21 (2): when CBN's rate list cannot be read, a payment's sheet says "No CBN rate was published within 10
// days before this payment", a fact Caracal does not have.
//
// Promise: lib/money/earnings.ts header and readEarnings ("Without CBN's list, no payment is valued; the page says so
// and shows USDC only"): the page must say the list could not be read, not that CBN published nothing. Standing
// product rule: "a page never claims what it does not know". The route answers `status: "ok"` with every payment's
// `rate: null` in BOTH cases (list unreadable, or list read but no rate within 10 days), so the payment sheet
// (app/money/sheets.tsx PayDetail, `rate: null` branch) cannot tell them apart and always says "published none".
// Home, Spending and the Earnings hero word the unreadable case as "could not be read".
//
// Real: readEarnings (the route's own function) and its rateOnOrBefore, lib/money/derive paysOf, PayDetail (through
// MoneySheets and the d1 harness). Faked: the chain read (readSplitPayments returns one payment built with the
// repo's own Payment type), the CBN table (a RateSourceError, as fetchNfemTable throws), React's useState, @caracal/tax.
import { StrKey } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneySheets } from "../src/app/money/sheets";
import { paysOf } from "../src/lib/money/derive";
import { readEarnings } from "../src/lib/money/earnings";
import { RateSourceError, type RateTable } from "../src/lib/tax/cbn-rates";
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
          invoiceRef: "INV-21",
          from: "GPAYERD21PAYSHEETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        },
      ],
      coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 1000, to: "2026-11-30T09:00:00Z" },
      created: { eventId: "0000000000000000000-0000000001", txHash: "d".repeat(64), ledger: 1, occurredAt: "2026-01-02T00:00:00Z" },
    }),
  };
});

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 21));
const NOW = () => new Date("2026-11-30T10:00:00Z");

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { location: { assign: () => {} } };
});

/** What the payment's sheet says, for the payment the route returns when CBN's list is `table` (an Error: unreadable). */
async function sheetWords(table: RateTable | Error) {
  const outcome = await readEarnings(WALLET, {
    chain: {} as never,
    rateTable: async () => {
      if (table instanceof Error) throw table;
      return table;
    },
    now: NOW,
  });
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

describe("adversary d21: the payment sheet when there is no CBN rate", () => {
  it("control: with a rate in CBN's list the sheet names the CBN rate and the payment is valued", async () => {
    const r = await sheetWords({ byDate: new Map([["2026-11-25", "1500.00"]]), conflicting: new Set() });
    expect(r.pay.kobo).not.toBeNull();
    expect(r.said).toContain("CBN official rate");
  });

  it("control: CBN's list read but holding no rate within 10 days of the payment: 'published' none is true", async () => {
    const r = await sheetWords({ byDate: new Map([["2026-01-05", "1500.00"]]), conflicting: new Set() });
    expect(r.pay.kobo).toBeNull();
    expect(r.said).toContain("No CBN rate was published within 10 days before this payment");
  });

  it("CBN's list could not be read at all: the sheet does not say CBN published no rate", async () => {
    const r = await sheetWords(new RateSourceError("Caracal could not reach the CBN rate list."));
    // The route returned the same rate: null as above, but here Caracal does not know what CBN published.
    expect(r.pay.kobo).toBeNull();
    expect(r.said).not.toMatch(/No CBN rate was published/);
  });
});
