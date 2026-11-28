// Codex invoices R5 (REVISE, 2 findings, both P2).
//
// #1: every confirmation ({ ref: "opened" | "cancelled" }, caracal.invoiceConfirmed) shares one localStorage map,
// and setConfirmed read and rewrote it with no lock: two tabs confirming different cancellations could each read the
// old map, one store and verify its entry and remove its pending record, and the other then write its stale copy over
// it, so after a reload a lagging read showed the first cancelled invoice open with its pay link. Every change to the
// map is now made under its own Web Lock, and a drop removes only the record its read settled ("opened" settling never
// removes a newer "cancelled").
//
// #2: the receipt scan stopped once the cursor's ledger reached the tip read first, even when a full page ended inside
// that ledger and the payment's event came later in it. It now asks for the next page then, and stops at the tip only
// once the cursor is past it or a page that reached it was short.
//
// Real: src/lib/invoices/confirmed.ts (the page's confirmation map), chain.ts, the shared Web Locks stand-in. Faked: storage, the chain.
import { Buffer } from "buffer";
import { xdr, type rpc } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findPaymentTx } from "../src/lib/invoices/chain";
import { SPLIT_ID as SPLIT } from "./relay-fixtures";

const REF = "ab".repeat(16);
const TIP = 500_000;
const token = (ledger: number, n = 1) => `${(BigInt(ledger) << BigInt(32)).toString().padStart(19, "0")}-${String(n).padStart(10, "0")}`;
const splitEvent = (ref: string, tx: string) => ({
  topic: [xdr.ScVal.scvSymbol("split"), xdr.ScVal.scvSymbol("v1")],
  value: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("invoice_ref"), val: xdr.ScVal.scvBytes(Buffer.from(ref, "hex")) })]),
  txHash: tx,
});
function reader(pages: { events: unknown[]; cursor: string }[]) {
  const getEvents = vi.fn(async () => pages[Math.min(getEvents.mock.calls.length - 1, pages.length - 1)]);
  return { r: { getLatestLedger: async () => ({ sequence: TIP }), getEvents } as unknown as Pick<rpc.Server, "getEvents" | "getLatestLedger">, getEvents };
}

describe("Codex invoices R5 #2: the receipt scan finishes the tip ledger", () => {
  it("a full page that ends in the tip ledger is followed by the next, where the payment is", async () => {
    const others = Array.from({ length: 200 }, (_, i) => splitEvent("cd".repeat(16), `OTHER${i}`));
    const { r } = reader([
      { events: others, cursor: token(TIP, 200) },
      { events: [splitEvent(REF, "PAID")], cursor: token(TIP, 201) },
    ]);
    expect(await findPaymentTx(r, SPLIT, REF)).toBe("PAID");
  });

  it("control: a short page that reaches the tip ends the scan", async () => {
    const { r, getEvents } = reader([{ events: [splitEvent("cd".repeat(16), "OTHER")], cursor: token(TIP, 1) }]);
    expect(await findPaymentTx(r, SPLIT, REF)).toBeNull();
    expect(getEvents).toHaveBeenCalledTimes(1);
  });

  it("control: a cursor past the tip ends the scan, even after a full page", async () => {
    const others = Array.from({ length: 200 }, (_, i) => splitEvent("cd".repeat(16), `OTHER${i}`));
    const { r, getEvents } = reader([{ events: others, cursor: token(TIP + 1, 1) }]);
    expect(await findPaymentTx(r, SPLIT, REF)).toBeNull();
    expect(getEvents).toHaveBeenCalledTimes(1);
  });
});

function storage(kept: Map<string, string>) {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    },
  });
}
const KEY = "caracal.invoiceConfirmed";
const A = "11".repeat(16);
const B = "22".repeat(16);

describe("Codex invoices R5 #1: the confirmation map is changed only under its lock", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("another tab confirming another invoice from its own copy of the map does not erase this tab's confirmation", async () => {
    const kept = new Map<string, string>();
    storage(kept);
    const { browserLocks } = await import("../src/lib/auth/creation-lock");
    const { updateConfirmed } = await import("../src/lib/invoices/confirmed");
    // The other tab, holding the map's lock: it read the map (empty) and writes its copy with its own entry later.
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    const other = browserLocks()!.request(KEY, { ifAvailable: true }, async () => {
      const copy = JSON.parse(kept.get(KEY) ?? "{}") as Record<string, string>;
      await held;
      kept.set(KEY, JSON.stringify({ ...copy, [A]: "cancelled" }));
    });
    const mine = updateConfirmed(B, "cancelled");
    await new Promise((r) => setTimeout(r, 60));
    release();
    await other;
    expect(await mine).toBe(true);
    expect(JSON.parse(kept.get(KEY)!)).toEqual({ [A]: "cancelled", [B]: "cancelled" });
  });

  it("an \"opened\" a read settled does not remove a cancellation confirmed since", async () => {
    const kept = new Map<string, string>([[KEY, JSON.stringify({ [A]: "cancelled" })]]);
    storage(kept);
    const { confirmedOf, updateConfirmed } = await import("../src/lib/invoices/confirmed");
    expect(await updateConfirmed(A, null, "opened")).toBe(true);
    expect(confirmedOf(A)).toBe("cancelled");
    expect(JSON.parse(kept.get(KEY)!)).toEqual({ [A]: "cancelled" });
  });

  it("control: a settled record is dropped, and \"opened\" never replaces \"cancelled\"", async () => {
    const kept = new Map<string, string>([[KEY, JSON.stringify({ [A]: "opened", [B]: "cancelled" })]]);
    storage(kept);
    const { confirmedOf, updateConfirmed } = await import("../src/lib/invoices/confirmed");
    expect(await updateConfirmed(A, null, "opened")).toBe(true);
    expect(await updateConfirmed(B, "opened")).toBe(true);
    expect(confirmedOf(A)).toBeNull();
    expect(confirmedOf(B)).toBe("cancelled");
  });
});
