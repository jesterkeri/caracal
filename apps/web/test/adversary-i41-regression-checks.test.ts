// Adversary i41 (a fresh, goal-briefed pass on 28ee501 over the whole invoices component). No defect proven; these are
// the attacks that were run and failed, kept as regression checks.
//
// Promise (apps/web/src/lib/invoices/attempt.ts header: "begun under the invoice's Web Lock ... only when no record is
// there"; "a record is removed only by the attempt whose outcome is certain"; pay-client.tsx payNow: "The shared record
// decides, not this tab's copy of it"; chain.ts findPaymentTx: "never throws ... bounded"):
//   1. two begins of the same attempt at once: exactly one is recorded;
//   2. an attempt's end never removes another attempt's record, even with the same last ledger;
//   3. a receipt lookup is not stopped by an odd event of the split contract, and does bounded work;
//   4. a second tab whose last draw still offers Pay (the page listens to no storage event) sends nothing once another
//      tab has recorded a payment that may still land: the press reads the shared record.
//
// Real: attempt.ts, chain.ts findPaymentTx, the pay page, the shared Web Locks stand-in. Faked: localStorage (a Map),
// the network reads and the payment's outcome, the kit, and a small stateful React (a state change draws one task later).
import { Buffer } from "buffer";
import { xdr, type rpc } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const PAYER = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const AMOUNT = BigInt(1_500_000_000);
const PAY_KEY = `caracal.payPending.${SPLIT}.${REF}`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.doUnmock("@/lib/invoices/chain");
  vi.resetModules();
});

describe("attempt records", () => {
  it("two begins at once on one slot: exactly one is recorded", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: memoryStorage(kept).localStorage });
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    const [a, b] = await Promise.all([g.beginAttempt(slot, 2060), g.beginAttempt(slot, 2060)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(kept.get(PAY_KEY)).toBe("2060");
  });

  it("ending one attempt never removes another's record, even with the same last ledger", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: memoryStorage(kept).localStorage });
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    const first = await g.beginAttempt(slot, 2060);
    if (!first.ok) throw new Error("not begun");
    expect(await g.endAttempt(slot, first.attempt.id)).toBe(true);
    const second = await g.beginAttempt(slot, 2060);
    if (!second.ok) throw new Error("not begun");
    // The first attempt's late end (same ledger, its own id) finds another attempt's record and leaves it.
    expect(await g.endAttempt(slot, first.attempt.id, undefined, 2060)).toBe(true);
    expect(g.attemptIn(slot)).toEqual(second.attempt);
  });
});

describe("the receipt lookup", () => {
  const token = (ledger: number, n = 1) => `${(BigInt(ledger) << BigInt(32)).toString().padStart(19, "0")}-${String(n).padStart(10, "0")}`;
  const split = (value: xdr.ScVal, tx: string, topic: xdr.ScVal[] = [xdr.ScVal.scvSymbol("split"), xdr.ScVal.scvSymbol("v1")]) => ({ topic, value, txHash: tx });
  const mine = (tx: string) => split(xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("invoice_ref"), val: xdr.ScVal.scvBytes(Buffer.from(REF, "hex")) })]), tx);
  const reader = (pages: { events: unknown[]; cursor: string }[], tip = 500_000) => {
    const getEvents = vi.fn(async () => pages[Math.min(getEvents.mock.calls.length - 1, pages.length - 1)]);
    return { r: { getLatestLedger: async () => ({ sequence: tip }), getEvents } as unknown as Pick<rpc.Server, "getEvents" | "getLatestLedger">, getEvents };
  };

  it("odd events (void, bytes, a number, no topics) do not hide the real payment after them", async () => {
    const { findPaymentTx } = await import("../src/lib/invoices/chain");
    const odd = [
      split(xdr.ScVal.scvVoid(), "VOID"),
      split(xdr.ScVal.scvBytes(Buffer.from(REF, "hex")), "BYTES"),
      split(xdr.ScVal.scvU64(new xdr.Uint64(7)), "NUMBER"),
      split(xdr.ScVal.scvVoid(), "NOTOPIC", []),
    ];
    const { r } = reader([{ events: [...odd, mine("PAID")], cursor: token(500_000) }]);
    expect(await findPaymentTx(r, SPLIT, REF)).toBe("PAID");
  });

  it("control: with no payment among the events it answers null", async () => {
    const { findPaymentTx } = await import("../src/lib/invoices/chain");
    const { r } = reader([{ events: [split(xdr.ScVal.scvVoid(), "VOID")], cursor: token(500_000) }]);
    expect(await findPaymentTx(r, SPLIT, REF)).toBeNull();
  });

  it("an RPC that pages for ever with no match is asked a bounded number of times", async () => {
    const { findPaymentTx } = await import("../src/lib/invoices/chain");
    let n = 0;
    const getEvents = vi.fn(async () => ({ events: Array.from({ length: 200 }, () => split(xdr.ScVal.scvVoid(), "X")), cursor: token(380_000 + ++n, 1) }));
    const r = { getLatestLedger: async () => ({ sequence: 500_000 }), getEvents } as unknown as Pick<rpc.Server, "getEvents" | "getLatestLedger">;
    expect(await findPaymentTx(r, SPLIT, REF)).toBeNull();
    expect(getEvents.mock.calls.length).toBeLessThanOrEqual(31);
  });
});

type El = { props?: { children?: unknown; onClick?: () => unknown; disabled?: boolean } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ").replace(/\s+/g, " ");
}
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
function enabledButton(node: unknown, text: string): El | null {
  let found: El | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onClick === "function" && el.props.disabled !== true && texts(el.props.children).includes(text)) found = el;
  });
  return found;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean) {
  const end = Date.now() + 10_000;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`never drawn: ${what}`);
    await wait(5);
  }
}

/** One tab of the pay page over the shared storage. `pay` is what a payment sent from it does. */
async function loadTab(kept: Map<string, string>, pay: () => Promise<unknown>) {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { localStorage: memoryStorage(kept).localStorage });
  const slots: unknown[] = [];
  let hook = 0;
  let mounted = false;
  let mod: { default: (p: { split: string; invoiceRef: string }) => unknown } | undefined = undefined;
  const view = { dom: null as unknown };
  const payCalls = vi.fn();
  const draw = () => {
    hook = 0;
    view.dom = mod!.default({ split: SPLIT, invoiceRef: REF });
  };
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = hook++;
        if (!(at in slots)) slots[at] = typeof init === "function" ? (init as () => unknown)() : init;
        return [
          slots[at],
          (v: unknown) => {
            slots[at] = typeof v === "function" ? (v as (p: unknown) => unknown)(slots[at]) : v;
            setTimeout(draw, 0);
          },
        ];
      },
      useEffect: (fn: () => unknown) => {
        if (mounted) return;
        mounted = true;
        void fn();
      },
    };
  });
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      latestLedger: async () => 1000,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      readInvoice: async () => ({ amount: AMOUNT, status: "open" }),
      readInvoiceAt: async () => ({ invoice: { amount: AMOUNT, status: "open" }, ledger: 1001 }),
      readUsdcBalance: async () => BigInt(10_000_000_000),
      findPaymentTx: async () => null,
      payInvoice: async () => (payCalls(), pay()),
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {}, connectWallet: async () => ({ contractId: PAYER }) }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  await until("the invoice", () => /Pay an invoice/.test(texts(view.dom)) && /USDC/.test(texts(view.dom)));
  await enabledButton(view.dom, "Use my existing wallet")!.props!.onClick!();
  await until("the connected wallet", () => /Paying from/.test(texts(view.dom)));
  return { view, payCalls };
}

describe("a second tab that still offers Pay", () => {
  it("sends nothing once another tab's payment is recorded, and says it may still go through", async () => {
    const kept = new Map<string, string>();
    let closePrompt = () => {};
    const prompt = new Promise<void>((r) => (closePrompt = r));
    const first = await loadTab(kept, () => prompt.then(() => ({ kind: "not-sent", message: "The passkey prompt was closed." })));
    // Tab 2 loads before tab 1 presses Pay: nothing is recorded yet, so it offers Pay.
    const second = await loadTab(kept, async () => ({ kind: "done", hash: "d".repeat(64) }));
    expect(enabledButton(second.view.dom, "Pay 150.00 USDC"), "control: tab 2 offers Pay while nothing is recorded").not.toBeNull();

    // Tab 1 (its page lives in the first module graph, whose button handler is kept in its last draw) presses Pay.
    void enabledButton(first.view.dom, "Pay 150.00 USDC")!.props!.onClick!();
    await until("tab 1's record", () => kept.has(PAY_KEY));

    // Tab 2's last draw is unchanged (no state changed there), and it is pressed.
    await enabledButton(second.view.dom, "Pay 150.00 USDC")!.props!.onClick!();
    await until("tab 2's notice", () => /may still go through/.test(texts(second.view.dom)));
    expect(second.payCalls, "tab 2 sent no payment").not.toHaveBeenCalled();
    closePrompt();
    await until("tab 1's record gone", () => !kept.has(PAY_KEY));
  });
});
