// Adversary i42 (a fresh, goal-briefed pass on 1e75efc over the whole invoices component). No defect proven; these are
// the attacks that were run on the real code and failed, kept as regression checks.
//
// Promises (apps/web/src/lib/invoices/attempt.ts header: "a record is removed only by the attempt whose outcome is
// certain"; "a record an earlier version wrote is still read, as an attempt of its own"; amount.ts parseUsdc: "Null
// unless it is a plain positive amount with at most 7 decimals"; chain.ts readInvoice: "an unknown answer is never turned
// into 'no invoice'"; errors.ts splitErrorText: an error is the split's only when the text says the split raised it):
//   1. storage that refuses to let go of an attempt's id (but lets go of its ledger) leaves a stale id that never holds
//      Pay or Cancel, never lets an old end remove a newer attempt, and a record an earlier version writes over it is
//      still an attempt that can be ended;
//   2. an amount in any digit form but plain ASCII digits is refused, and the largest and smallest accepted are exact;
//   3. a contract read in a form Caracal does not know (an unknown status, a number for an amount, a short tuple, a map)
//      throws instead of reading as no invoice or as an open one;
//   4. odd event cursors and hostile contract-error text neither throw nor mislead.
//
// Real: attempt.ts, amount.ts, chain.ts (readInvoice, cursorLedger), errors.ts. Faked: localStorage (a Map), the
// network's simulation answers.
import { nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const PAY_KEY = `caracal.payPending.${SPLIT}.${REF}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("an attempt's record when storage will not let go of its id", () => {
  /** A storage that refuses to remove any key ending in ".id" (it keeps every other write). */
  function stubbornIds(kept: Map<string, string>) {
    const base = memoryStorage(kept).localStorage;
    return {
      ...base,
      removeItem: (k: string) => {
        if (k.endsWith(".id")) throw new Error("refused");
        base.removeItem(k);
      },
    };
  }

  it("a stale id holds nothing, and the next attempt is recorded and ended normally", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: stubbornIds(kept) });
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    const first = await g.beginAttempt(slot, 2060);
    if (!first.ok) throw new Error("not begun");
    expect(await g.endAttempt(slot, first.attempt.id)).toBe(true);
    // The ledger went, the id stayed: that is no record.
    expect(kept.has(PAY_KEY)).toBe(false);
    expect(kept.get(`${PAY_KEY}.id`)).toBe(first.attempt.id);
    expect(g.attemptIn(slot)).toBeNull();
    const second = await g.beginAttempt(slot, 2100);
    if (!second.ok) throw new Error("a stale id must not hold a new attempt");
    expect(second.attempt.id).not.toBe(first.attempt.id);
    // The first attempt's late end finds another attempt's record and leaves it.
    expect(await g.endAttempt(slot, first.attempt.id, undefined, 2060)).toBe(true);
    expect(g.attemptIn(slot)).toEqual(second.attempt);
    expect(await g.endAttempt(slot, second.attempt.id)).toBe(true);
    expect(g.attemptIn(slot)).toBeNull();
  });

  it("a record an earlier version writes over a stale id is still an attempt that can be ended", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: stubbornIds(kept) });
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    const first = await g.beginAttempt(slot, 2060);
    if (!first.ok) throw new Error("not begun");
    await g.endAttempt(slot, first.attempt.id);
    // An old tab, still running the earlier version, writes a bare ledger and no id.
    kept.set(PAY_KEY, "2200");
    const seen = g.attemptIn(slot);
    expect(seen?.by).toBe(2200);
    // Held: nothing new begins over it.
    const refused = await g.beginAttempt(slot, 2300);
    expect(refused.ok).toBe(false);
    // A check that settled that exact record (id and ledger as read) removes it.
    expect(await g.endAttempt(slot, seen!.id, undefined, 2200)).toBe(true);
    expect(kept.has(PAY_KEY)).toBe(false);
  });

  it("control: with storage that lets go, the same sequence leaves no stale id", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: memoryStorage(kept).localStorage });
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    const first = await g.beginAttempt(slot, 2060);
    if (!first.ok) throw new Error("not begun");
    await g.endAttempt(slot, first.attempt.id);
    expect(kept.size).toBe(0);
  });
});

describe("amounts", () => {
  it("refuses any digit that is not an ASCII digit, and any other spelling of a number", async () => {
    const { parseUsdc } = await import("../src/lib/invoices/amount");
    const bad = ["１２", "١٢", "1_000", "0x10", "1e2", "+5", "5.", ".5", "5..0", "5 5", "5\n5", "\u00005", "NaN", "Infinity", "10000000000", "1000000000.0000001", "00000000001"];
    for (const text of bad) expect(parseUsdc(text), JSON.stringify(text)).toBeNull();
  });

  it("the largest and the smallest accepted amounts are exact", async () => {
    const { parseUsdc, formatUsdc } = await import("../src/lib/invoices/amount");
    expect(parseUsdc("1000000000")).toBe(BigInt(10_000_000_000_000_000));
    expect(parseUsdc("0.0000001")).toBe(BigInt(1));
    expect(parseUsdc("  5  ")).toBe(BigInt(50_000_000));
    expect(formatUsdc(BigInt(10_000_000_000_000_000))).toBe("1000000000.00");
    expect(formatUsdc(BigInt(1))).toBe("0.0000001");
  });
});

describe("a contract read in a form Caracal does not know", () => {
  const server = (retval: xdr.ScVal | undefined) => ({ simulateTransaction: vi.fn(async () => ({ result: { retval, auth: [] }, latestLedger: 100 })) }) as unknown as rpc.Server;
  const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
  const u32 = (n: number) => nativeToScVal(n, { type: "u32" });

  it("an unknown status, a number amount, a short tuple, a map and no answer all throw", async () => {
    const { readInvoice } = await import("../src/lib/invoices/chain");
    const odd: (xdr.ScVal | undefined)[] = [
      xdr.ScVal.scvVec([i128(BigInt(5)), u32(3)]),
      xdr.ScVal.scvVec([u32(5), u32(0)]),
      xdr.ScVal.scvVec([i128(BigInt(5))]),
      xdr.ScVal.scvMap([]),
      xdr.ScVal.scvBool(true),
      undefined,
    ];
    for (const v of odd) await expect(readInvoice(server(v), SPLIT, REF)).rejects.toThrow();
  });

  it("control: a void answer is no invoice, and a well-formed one reads", async () => {
    const { readInvoice } = await import("../src/lib/invoices/chain");
    expect(await readInvoice(server(xdr.ScVal.scvVoid()), SPLIT, REF)).toBeNull();
    expect(await readInvoice(server(xdr.ScVal.scvVec([i128(BigInt(5)), u32(2)])), SPLIT, REF)).toEqual({ amount: BigInt(5), status: "cancelled" });
  });
});

describe("event cursors and contract-error text", () => {
  it("odd cursors are not a ledger, and a paging token is read as its top 32 bits", async () => {
    const { cursorLedger } = await import("../src/lib/invoices/chain");
    for (const c of [undefined, null, 5, "", "abc", "-1", "1-", "1-2-3", "9".repeat(21), "0", "0000000000000000000-0000000000"]) expect(cursorLedger(c), String(c)).toBeNull();
    const toid = (BigInt(1234) << BigInt(32)).toString();
    expect(cursorLedger(toid)).toBe(1234);
    expect(cursorLedger(`${toid}-0000000007`)).toBe(1234);
  });

  it("an error number that is not a split error, or too large to be one, reads as none", async () => {
    const { splitErrorText } = await import("../src/lib/invoices/errors");
    expect(splitErrorText(`Error(Contract, #${"9".repeat(400)})`, SPLIT)).toBeNull();
    expect(splitErrorText("Error(Contract, #14)", SPLIT)).toBeNull();
    expect(splitErrorText("Error(Contract, #6)", SPLIT)).toBe("This invoice has already been paid.");
  });
});
