// Adversary d27 (1): anyone can lock a person out of Home and Money by sending their split contract one stroop of USDC.
//
// A token transfer to a contract address needs nobody's permission, and Caracal has no screen that calls the split's
// owner-only `reconcile()` (apps/web/src only lists it in the relay policy). The payments read behind POST /money/earnings
// (lib/money/earnings.ts readEarnings) is the tax page's strict reader, lib/tax/chain-payments.ts readSplitPayments, which
// throws when the contract holds more USDC than its three pots add up to ("held > pots": USDC "sent straight to the
// contract and not reconciled"), and throws for the rest of the RPC's history window once the owner HAS reconciled (a
// `reconciled` event). readEarnings turns the throw into status "unavailable"; Home and Money (app/home/page.tsx and
// app/money/page.tsx `failed`) answer that with "This did not load" and a Try again that can never succeed, in place of
// every tab, and /setup (which calls wallet and split "done") sends the person to that dead end.
//
// Those two refusals protect a tax estimate ("so it cannot show a tax estimate"). Money is display: its pots come from
// the browser's own read of the split, and unrecorded USDC is in no pot, so Safe to spend, the pots and the payments
// are all still true. d26 found the same family for an earlier split wasm and the fix was to read for display without
// the refusal; no decisions row names unrecorded USDC as left open for Money.
//
// Promise: lib/money/earnings.ts header ("This is display, not the tax estimate"); docs/decisions.md 2026-11-30 d26 (1);
// the pass's goal 5 (a page "has no way forward ... for data a person or the network could produce"). A fix that reads
// the payments for display without these two tax refusals passes this test. The controls (USDC held equals the pots, so
// nothing is unrecorded) are read, and a clean history draws the Money page.
//
// Real: readEarnings, readSplitPayments, MoneyPage (run as a function through the d1 harness), lib/money. Faked: the chain
// reader (answers pages built with the SDK's own XDR encoder), the CBN rate table, React's useState and useMemo, the
// useMoney hook (fixed state), today's date, the snackbar hook.
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { SPLIT } from "../src/lib/stellar/config";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { readEarnings, type EarningsOutcome } from "../src/lib/money/earnings";
import type { ChainReader, EventsPage, RawEvent } from "../src/lib/tax/chain-payments";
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

describe("adversary d27: USDC nobody recorded does not take Home and Money away", () => {
  it("control: USDC held equals the pots, so the payments are read and the Money page draws", async () => {
    const outcome = await read(chain(130_000_000, 130_000_000));
    expect(outcome.status).toBe("ok");
    const t = moneyPage(outcome);
    expect(t).not.toContain("This did not load");
    expect(t).toContain("Safe to spend");
  });

  it("a stranger's one stroop of USDC sent straight to the split does not make the payments read unavailable", async () => {
    const outcome = await read(chain(130_000_001, 130_000_000));
    expect(outcome.status, outcome.status === "unavailable" ? outcome.message : "").toBe("ok");
  });

  it("Money does not replace its tabs with 'This did not load' and a Try again that cannot succeed (one stroop sent straight to the split)", async () => {
    const t = moneyPage(await read(chain(130_000_001, 130_000_000)));
    expect(t).not.toContain("This did not load");
  });

  it("after the owner reconciled that USDC, the `reconciled` event in the RPC's window does not make the read unavailable either", async () => {
    const outcome = await read(chain(130_000_000, 130_000_000, [reconciledEvent()]));
    expect(outcome.status, outcome.status === "unavailable" ? outcome.message : "").toBe("ok");
  });
});
