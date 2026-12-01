// Adversary d26 (3): a wallet whose split runs Caracal's own earlier split wasm cannot use Home or Money at all.
//
// lib/stellar/config.ts: `SPLIT.earlierWasmHashes` are splits that "keep working through the relay, so their USDC is never
// stranded", and lib/split/actions.ts loadSplit accepts them (SPLIT_CALLABLE_WASM): the pots and settings are read and
// shown as `present`. But POST /money/earnings (lib/money/earnings.ts readEarnings) reads payments with the tax page's
// strict reader, whose readSplitPayments refuses an earlier wasm before it reads anything ("cannot prove it has every
// payment a full-year estimate needs ... an estimate for it needs a payment history service Caracal does not have yet").
// readEarnings turns that into status "unavailable", and Home and Money (app/money/page.tsx, app/home/page.tsx `failed`)
// answer an unavailable read with "This did not load" and Try again, in place of every tab: Safe to spend, bills,
// subscriptions, goals and Move to Spend are all out of reach, although the pots were read fine, and Try again can never
// succeed. The Money page is display, not the tax estimate (earnings.ts header), so it does not need the proof that a
// full-year estimate needs; the same reader already returns `complete: false` for a window with no creation event.
// The guided setup calls such a split "done" and sends the person to Home, which then shows the dead end.
//
// Promise: lib/money/earnings.ts header ("This is display, not the tax estimate"); task goal 5 (a page "has no way
// forward ... for data a person or the network could produce"); docs/decisions.md 2026-11-29 (Money reads "the tax
// page's chain read"; no row names an earlier-wasm split as left open for Money). A fix reads the payments for display
// without that refusal (or shows what it can), and passes this test. The control (the current wasm, no events yet) is read.
//
// Real: readEarnings, readSplitPayments, MoneyPage (run as a function through the d1 harness), lib/money. Faked: the chain
// reader (answers a recorded-shape page with no events), the CBN rate table, React's useState and useMemo, the useMoney
// hook (fixed state), today's date, the snackbar hook.
import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { SPLIT } from "../src/lib/stellar/config";
import { readEarnings, type EarningsOutcome } from "../src/lib/money/earnings";
import type { ChainReader, EventsPage } from "../src/lib/tax/chain-payments";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

// @caracal/tax does not resolve through the node_modules links: it is served from the workspace's own source.
vi.mock("@caracal/tax", () => import("../../../packages/tax/src/index"));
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

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 9));
const LEDGER = 1000;
const retention = { latestLedger: LEDGER, oldestLedger: 500, latestLedgerCloseTime: "1796000000", oldestLedgerCloseTime: "1795400000" };
// A Stellar TOID keeps the ledger in its upper 32 bits: this cursor sits at the newest ledger.
const cursor = `${(BigInt(LEDGER) * BigInt(4294967296)).toString().padStart(19, "0")}-0000000000`;
const page = (): EventsPage => ({ ...retention, events: [], cursor });

/** A chain whose split contract runs `hash` and has recorded no payment. */
const chainRunning = (hash: string): ChainReader => ({
  health: async () => retention,
  instance: async () => ({ kind: "wasm", hash }),
  events: async () => page(),
  eventsAfter: async () => page(),
  transaction: async () => {
    throw new Error("no payment to confirm");
  },
  holdings: async () => ({ held: BigInt(0), pots: BigInt(0), ledger: LEDGER }),
});

const read = (hash: string) => readEarnings(WALLET, { chain: chainRunning(hash), rateTable: async () => ({ byDate: new Map([["2026-11-30", "1500.00"]]), conflicting: new Set<string>() }), now: () => new Date("2026-11-30T12:00:00Z") });

const USDC = BigInt(10_000_000);
const present = { kind: "present", split: "CSPLIT", ledger: LEDGER, pots: { tax: BigInt(10) * USDC, goal: BigInt(20) * USDC, spend: BigInt(100) * USDC }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };

function moneyPage(outcome: EarningsOutcome): string {
  (globalThis as unknown as { window: unknown }).window = { location: { hash: "#spending" } };
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
    split: { kind: "read", loaded: present },
    earnings: { kind: "read", outcome },
    plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return text(mount(MoneyPage as (p: unknown) => unknown, {})());
}

describe("adversary d26: a split on Caracal's earlier wasm still gets its Money page", () => {
  it("control: a split on the current wasm with no payments yet is read, and its Money page draws", async () => {
    const outcome = await read(SPLIT.wasmHash);
    expect(outcome.status).toBe("ok");
    const t = moneyPage(outcome);
    expect(t).not.toContain("This did not load");
    expect(t).toContain("Safe to spend");
  });

  it("the payments read does not refuse a split the pots read accepts (earlier wasm)", async () => {
    const outcome = await read(SPLIT.earlierWasmHashes[0]);
    expect(outcome.status, outcome.status === "unavailable" ? outcome.message : "").not.toBe("unavailable");
  });

  it("Money does not replace its tabs with 'This did not load' and a Try again that cannot succeed (earlier wasm)", async () => {
    const t = moneyPage(await read(SPLIT.earlierWasmHashes[0]));
    expect(t).not.toContain("This did not load");
  });
});
