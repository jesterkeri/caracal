// Codex design R2 (REVISE, one P1 and one P2).
// P1: Money's display read (forDisplay, d26 and d27) let through USDC that is not a recorded payment (held above the pots,
// or credited by a `reconciled` event) without a word, so a tax estimate made before it still counted as current and Safe
// to spend counted that USDC as safe to spend, while a fresh estimate would refuse it. The display read now reports it
// (`unclassified`), and taxBasis lets no estimate stand over it: Safe to spend is "On hold", says why, offers no link to
// an estimate that would be refused, and keeps the pots and Cash out.
// P2: an estimate's year was taken from when it was made, so on 1 January a fresh estimate of the year before counted as
// this year's. The Tax page now keeps the estimate's taxYear, Money compares it with this Lagos year, and a record
// without one is refused.
// Real: readEarnings, readSplitPayments, taxBasis, readTaxSeen/writeTaxSeen, thisYears, MoneyPage (through the d1
// harness). Faked as in adversary d27: the chain reader (SDK-encoded events), the CBN table, React state, useMoney's
// state, today, the snackbar hook.
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { SPLIT } from "../src/lib/stellar/config";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { readEarnings, type EarningsOutcome } from "../src/lib/money/earnings";
import { readTaxSeen, taxBasis, writeTaxSeen, type TaxSeen } from "../src/lib/money/plans";
import { thisYears } from "../src/lib/money/use-money";
import { readSplitPayments, type Unclassified } from "../src/lib/tax/chain-payments";
import type { ChainReader, EventsPage, RawEvent } from "../src/lib/tax/chain-payments";
import { componentNamed, mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

// @caracal/tax does not resolve through the node_modules links: it is served from the workspace's own source.
vi.mock("@caracal/tax", () => import("../../../packages/tax/src/index"));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState, useMemo: <T,>(f: () => T) => f() };
});
vi.mock("@/lib/money/use-money", async (orig) => ({ ...(await orig<typeof import("../src/lib/money/use-money")>()), useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});
vi.mock("@/lib/auth/wallet-binding", async () => {
  const { memStore } = await import("./adversary-d1-harness");
  return { browserStore: memStore() };
});

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 9));
const SPLIT_CONTRACT = splitAddressFor(WALLET);
const LEDGER = 1000;
const retention = { latestLedger: LEDGER, oldestLedger: 500, latestLedgerCloseTime: "1796000000", oldestLedgerCloseTime: "1795400000" };
// A Stellar TOID keeps the ledger in its upper 32 bits: this cursor sits at the newest ledger.
const toid = (ledger: number, n: number) => `${(BigInt(ledger) * BigInt(4294967296)).toString().padStart(19, "0")}-${String(n).padStart(10, "0")}`;
const cursor = toid(LEDGER, 0);
const page = (events: RawEvent[]): EventsPage => ({ ...retention, events, cursor });

/** The contract's own `reconciled` v1 event, topics and value encoded with the SDK. */
const reconciledEvent = (): RawEvent => ({
  type: "contract",
  ledger: 900,
  ledgerClosedAt: "2026-11-29T10:00:00Z",
  contractId: SPLIT_CONTRACT,
  id: toid(900, 1),
  txHash: "a".repeat(64),
  topic: [xdr.ScVal.scvSymbol("reconciled").toXDR("base64"), xdr.ScVal.scvSymbol("v1").toXDR("base64")],
  value: xdr.ScVal.scvVoid().toXDR("base64"),
  inSuccessfulContractCall: true,
});

/** A chain whose split contract runs the current wasm, holds `held` USDC against pots that add up to `pots`, and has recorded `events`. */
const chain = (held: number, pots: number, events: RawEvent[] = []): ChainReader => ({
  health: async () => retention,
  instance: async () => ({ kind: "wasm", hash: SPLIT.wasmHash }),
  events: async () => page(events),
  eventsAfter: async () => page([]),
  transaction: async () => ({ status: "SUCCESS", ledger: 900, createdAt: "1795900000" }),
  holdings: async () => ({ held: BigInt(held), pots: BigInt(pots), ledger: LEDGER }),
});

const read = (c: ChainReader) => readEarnings(WALLET, { chain: c, rateTable: async () => ({ byDate: new Map([["2026-11-30", "1500.00"]]), conflicting: new Set<string>() }), now: () => new Date("2026-11-30T12:00:00Z") });

const USDC = BigInt(10_000_000);
const present = { kind: "present", split: SPLIT_CONTRACT, ledger: LEDGER, pots: { tax: BigInt(10) * USDC, goal: BigInt(20) * USDC, spend: BigInt(100) * USDC }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };

function moneyPage(outcome: EarningsOutcome, taxSeen: TaxSeen | null = null): { words: string; tree: unknown } {
  (globalThis as unknown as { window: unknown }).window = { location: { hash: "#spending" } };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: present },
    earnings: { kind: "read", outcome },
    plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
    taxSeen,
    savePlans: () => true,
    retry: () => {},
  };
  const tree = mount(MoneyPage as (p: unknown) => unknown, {})();
  return { words: text(tree), tree };
}


const links = (tree: unknown) => {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n !== "object" || n === null) return;
    const e = n as { type?: unknown; props?: { href?: string; children?: unknown } };
    if (e.type === "a" && typeof e.props?.href === "string") out.push(e.props.href);
    walk(e.props?.children);
  };
  walk(tree);
  return out;
};
// An estimate made after everything the read holds: current unless something else stands against it.
const FRESH: TaxSeen = { totalKobo: BigInt(0), asOf: "2026-11-30T11:00:00.000Z", through: "2026-11-30T11:00:00.000Z", taxYear: 2026 };
const basisOf = (o: EarningsOutcome) => {
  if (o.status !== "ok") throw new Error(`read ${o.status}`);
  return taxBasis(FRESH, { payments: o.payments, coverageFrom: o.coverage.from, complete: o.complete, unclassified: o.unclassified });
};

describe("Codex design R2 P1: no tax estimate stands over USDC that is not a recorded payment", () => {
  it("control: nothing unrecorded, so a fresh estimate is current and Safe to spend is shown", async () => {
    const o = await read(chain(130_000_000, 130_000_000));
    expect(o.status === "ok" && o.unclassified).toBe(undefined);
    expect(basisOf(o).kind).toBe("current");
    expect(moneyPage(o, FRESH).words).not.toContain("On hold");
  });

  it("USDC held above the pots: the read says so, and the fresh estimate does not stand", async () => {
    const o = await read(chain(130_000_001, 130_000_000));
    expect(o.status === "ok" && o.unclassified).toEqual({ kind: "held" } satisfies Unclassified);
    expect(basisOf(o).kind).toBe("unclassified");
  });

  it("a reconciled event in the window: the read says so, with its day, and the fresh estimate does not stand", async () => {
    const o = await read(chain(130_000_000, 130_000_000, [reconciledEvent()]));
    expect(o.status === "ok" && o.unclassified).toEqual({ kind: "reconciled", at: "2026-11-29T10:00:00Z" } satisfies Unclassified);
    expect(basisOf(o).kind).toBe("unclassified");
  });

  it("Money over it: Safe to spend is On hold and says why, with no Tax page link, and keeps Cash out", async () => {
    const page = moneyPage(await read(chain(130_000_000, 130_000_000, [reconciledEvent()])), FRESH);
    // The Spending tab, drawn with what the Money page hands it.
    const el = componentNamed(page.tree, "SpendingTab")!;
    const tree = mount(el.type as (p: unknown) => unknown, el.props)();
    const words = text(tree);
    expect(words).toContain("On hold");
    expect(words).toContain("Caracal cannot tell whether tax is owed on it");
    expect(links(tree)).not.toContain("/tax");
    expect(links(tree)).toContain("/cashout");
  });

  it("the tax estimate's own read still refuses both", async () => {
    const want = { contract: SPLIT_CONTRACT, owner: WALLET, token: "CUSDC", wasmHash: SPLIT.wasmHash };
    await expect(readSplitPayments(chain(130_000_001, 130_000_000), want)).rejects.toThrow(/holds more USDC/);
    await expect(readSplitPayments(chain(130_000_000, 130_000_000, [reconciledEvent()]), want)).rejects.toThrow(/reconciled/);
  });
});

describe("Codex design R2 P2: an estimate counts for the tax year it is for, not the year it was made", () => {
  it("on 1 January 2027 a fresh estimate of 2026 is not this year's", () => {
    const seen: TaxSeen = { totalKobo: BigInt(5), asOf: "2027-01-01T08:00:00.000Z", through: "2027-01-01T07:59:30Z", taxYear: 2026 };
    expect(thisYears(seen, "2027-01-01")).toBeNull();
  });

  it("control: a 2026 estimate counts in 2026, and a 2027 one in 2027", () => {
    const seen: TaxSeen = { totalKobo: BigInt(5), asOf: "2026-12-31T08:00:00.000Z", through: "2026-12-31T07:59:30Z", taxYear: 2026 };
    expect(thisYears(seen, "2026-12-31")).toBe(seen);
    expect(thisYears({ ...seen, taxYear: 2027 }, "2027-01-02")).not.toBeNull();
  });

  it("the year is kept and read back; a record without one, as kept before, is refused", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(writeTaxSeen(store, WALLET, FRESH)).toBe(true);
    expect(readTaxSeen(store, WALLET)).toEqual(FRESH);
    m.set(`caracal-tax-seen-v1:${WALLET}`, JSON.stringify({ totalKobo: "5", asOf: FRESH.asOf, through: FRESH.through }));
    expect(readTaxSeen(store, WALLET)).toBeNull();
    for (const bad of ["2026", 2026.5, 1999, null]) {
      m.set(`caracal-tax-seen-v1:${WALLET}`, JSON.stringify({ totalKobo: "5", asOf: FRESH.asOf, through: FRESH.through, taxYear: bad }));
      expect(readTaxSeen(store, WALLET)).toBeNull();
    }
  });

  it("the Tax page keeps the year the estimate answered with", async () => {
    const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/app/tax/page.tsx", import.meta.url), "utf8"));
    expect(src).toContain("taxYear: body.context.taxYear");
  });
});
