// Adversary i43: the receipt scan (findPaymentTx, chain.ts) stops by the device clock: `Date.now() > until` with
// until = Date.now() + EVENT_LOOKUP_MS taken at the start. A device clock that steps forward while it runs (a sync after
// sleep, a manual change) ends the scan after the page being read, though only a few hundred milliseconds have passed
// and the pages that hold the payment are still to come: the paid invoice then says "The receipt link could not be
// found", for a payment the node has. The scan's own time bound (60 s) is meant to bound work, not to depend on the
// wall clock. Same pages, no clock step: the payment is found (control).
// Real: src/lib/invoices/chain.ts findPaymentTx. Faked: the RPC's getLatestLedger and getEvents, the clock (Date.now).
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

/** Three pages of other invoices' payments, then the page with this invoice's, each well below the tip ledger. */
function pages(afterFirst?: () => void) {
  const others = (n: number) => Array.from({ length: 200 }, (_, i) => splitEvent("cd".repeat(16), `OTHER${n}-${i}`));
  const all = [
    { events: others(1), cursor: token(100_000, 200) },
    { events: others(2), cursor: token(200_000, 200) },
    { events: [splitEvent(REF, "PAID")], cursor: token(300_000, 1) },
  ];
  let calls = 0;
  const getEvents = vi.fn(async () => {
    const page = all[Math.min(calls, all.length - 1)]!;
    calls++;
    if (calls === 1) afterFirst?.();
    return page;
  });
  return { r: { getLatestLedger: async () => ({ sequence: TIP }), getEvents } as unknown as Pick<rpc.Server, "getEvents" | "getLatestLedger">, getEvents };
}

afterEach(() => vi.restoreAllMocks());

describe("adversary i43: the receipt scan and a device clock that steps forward", () => {
  it("control: with the clock steady, the scan pages on to the payment", async () => {
    const { r, getEvents } = pages();
    expect(await findPaymentTx(r, SPLIT, REF)).toBe("PAID");
    expect(getEvents).toHaveBeenCalledTimes(3);
  });

  it("the clock steps forward 2 minutes after the first page: the scan still finds the payment", async () => {
    let step = 0;
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + step);
    const { r, getEvents } = pages(() => (step = 2 * 60_000));
    expect(await findPaymentTx(r, SPLIT, REF), `asked for ${getEvents.mock.calls.length} page(s) of 3`).toBe("PAID");
  });
});
