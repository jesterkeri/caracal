// Adversary i28. Goal 3 (a page offers Pay for an invoice this browser has seen paid; storage that refuses some
// writes; a read from an RPC node a ledger behind after a reload).
//
// Promise (docs/decisions.md, Adversary i27 row: "A payment that landed keeps its attempt record until 'paid' is
// stored (as Codex invoices R7 does for a cancellation), so a browser that refuses the write still holds back a second
// payment"; pay-client.tsx: a page never claims an outcome it does not know): once this browser has read the invoice
// paid, a later reload read by a node a ledger behind does not offer Pay again, even when the browser refuses the
// "paid" record, as long as the payment's own attempt record could still be kept to hold it back.
//
// Defect: i27 keeps the attempt record when a payment comes back "done" and "paid" could not be stored. The other two
// ways a payment is learned to have landed do not: a payment whose answer was lost ("unknown") and whose re-read then
// shows paid (payNow), and "Check again" reading paid (checkAgain). Both call endAttempt unconditionally while the
// "paid" write (fire and forget in reload()) was refused, so no record of anything is left, and a reload whose node
// still reads "open" offers "Pay 150.00 USDC" for an invoice this browser read as paid. (The contract refuses a second
// deposit, so no money moves twice; the page and the passkey prompt it opens are wrong.)
//
// Real: the pay page and src/lib/invoices/*, a stateful React (a state change draws again one task later), a
// localStorage shared by both loads that refuses writes to one key. Faked: the network reads (chain.ts), the kit and
// the payment's outcome (the same harness as adversary-i27-paid-then-lagging-reload).
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const PAYER = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const HASH = "d".repeat(64);
const AMOUNT = BigInt(1_500_000_000);
const CONFIRMED = "caracal.invoiceConfirmed";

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
/** The enabled button whose text contains `text`, or null. */
function enabledButton(node: unknown, text: string): El | null {
  let found: El | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onClick === "function" && el.props.disabled !== true && texts(el.props.children).includes(text)) found = el;
  });
  return found;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let stopDrawing = () => {};
afterEach(() => {
  stopDrawing();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.doUnmock("@/lib/invoices/chain");
  vi.resetModules();
});

/** One load of the pay page. `reads` is the status the node this load reaches says; `pay` is what a payment sent from it does. */
async function load(kept: Map<string, string>, reads: () => "open" | "paid" | "cancelled", pay: () => unknown, refuseKey?: string) {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const ls = memoryStorage(kept).localStorage;
  const store = {
    getItem: (k: string) => ls.getItem(k),
    removeItem: (k: string) => ls.removeItem(k),
    setItem: (k: string, v: string) => {
      if (k === refuseKey) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      ls.setItem(k, v);
    },
  };
  vi.stubGlobal("window", { localStorage: store });
  const slots: unknown[] = [];
  let hook = 0;
  let mounted = false;
  let mod: { default: (p: { split: string; invoiceRef: string }) => unknown } | undefined = undefined;
  const view = { dom: null as unknown };
  let stopped = false;
  stopDrawing = () => {
    stopped = true;
  };
  const draw = () => {
    if (stopped) return;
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
      readInvoice: async () => ({ amount: AMOUNT, status: reads() }),
      // At ledger 1001, not past the payment's last ledger (1060): an open read here proves nothing about the payment.
      readInvoiceAt: async () => ({ invoice: { amount: AMOUNT, status: reads() }, ledger: 1001 }),
      readUsdcBalance: async () => BigInt(10_000_000_000),
      findPaymentTx: async () => HASH,
      payInvoice: async () => pay(),
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {}, connectWallet: async () => ({ contractId: PAYER }) }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  await wait(60);
  return view;
}

async function connect(view: { dom: unknown }) {
  await enabledButton(view.dom, "Use my existing wallet")!.props!.onClick!();
  await wait(60);
}

const offersPay = (view: { dom: unknown }) => enabledButton(view.dom, "Pay 150.00 USDC");

/** A second load of the page in the same browser, read by a node a ledger behind (it still says "open"). */
async function reloadBehind(kept: Map<string, string>, refuseKey?: string) {
  const second = await load(kept, () => "open", () => undefined, refuseKey);
  // A page that knows the invoice is paid offers neither connecting nor Pay.
  if (enabledButton(second.dom, "Use my existing wallet")) await connect(second);
  return second;
}

describe("adversary i28: a payment learned to have landed by a read, then a reload read by a node a ledger behind", () => {
  it("control: a fresh browser that reads the invoice open offers Pay", async () => {
    const view = await load(new Map(), () => "open", () => undefined);
    await connect(view);
    expect(offersPay(view)).not.toBeNull();
  });

  it("control: the lost payment is re-read as paid and storage keeps the paid record: a lagging reload does not offer Pay", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "paid" = "open";
    const first = await load(
      kept,
      () => status,
      () => {
        status = "paid";
        return { kind: "unknown", message: "The answer was lost." };
      },
    );
    await connect(first);
    await enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
    await wait(60);
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    stopDrawing();
    const second = await reloadBehind(kept);
    expect(texts(second.dom)).toMatch(/This invoice is paid/);
    expect(offersPay(second)).toBeNull();
  });

  it("a lost payment re-read as paid, with the paid record refused: a lagging reload still does not offer Pay", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "paid" = "open";
    const first = await load(
      kept,
      () => status,
      () => {
        status = "paid";
        return { kind: "unknown", message: "The answer was lost." };
      },
      CONFIRMED,
    );
    await connect(first);
    await enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
    await wait(60);
    // This tab knows it: it read the invoice paid.
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    stopDrawing();

    const second = await reloadBehind(kept, CONFIRMED);
    const offered = offersPay(second);
    expect(offered, "the page offers Pay for an invoice this browser read as paid: " + texts(second.dom).slice(0, 300)).toBeNull();
  });

  it("Check again reads the lost payment paid, with the paid record refused: a lagging reload still does not offer Pay", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "paid" = "open";
    const first = await load(kept, () => status, () => ({ kind: "unknown", message: "The answer was lost." }), CONFIRMED);
    await connect(first);
    await enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
    await wait(60);
    expect(texts(first.dom)).toMatch(/Do not pay again yet/);
    // The payment lands after all; the payer presses "Check again" and reads the invoice paid.
    status = "paid";
    await enabledButton(first.dom, "Check again")!.props!.onClick!();
    await wait(60);
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    stopDrawing();

    const second = await reloadBehind(kept, CONFIRMED);
    const offered = offersPay(second);
    expect(offered, "the page offers Pay for an invoice this browser read as paid: " + texts(second.dom).slice(0, 300)).toBeNull();
  });

  // Added with the fix (not the adversary's): the pay page remembers a cancellation too (the pass's own unproven
  // suspicion), and a cancelled read with the record refused keeps the payment's record without saying it may land.
  it("a browser that read the invoice cancelled does not offer Pay when a later read lags", async () => {
    const kept = new Map<string, string>();
    const first = await load(kept, () => "cancelled", () => undefined);
    expect(texts(first.dom)).toMatch(/This invoice was cancelled/);
    stopDrawing();
    const second = await reloadBehind(kept);
    expect(texts(second.dom)).toMatch(/This invoice was cancelled/);
    expect(offersPay(second)).toBeNull();
  });

  it("Check again reads the invoice cancelled, with the record refused: it says so, and a lagging reload holds Pay back", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "cancelled" = "open";
    const first = await load(kept, () => status, () => ({ kind: "unknown", message: "The answer was lost." }), CONFIRMED);
    await connect(first);
    await enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
    await wait(60);
    status = "cancelled";
    await enabledButton(first.dom, "Check again")!.props!.onClick!();
    await wait(60);
    expect(texts(first.dom)).toMatch(/This invoice was cancelled/);
    expect(texts(first.dom)).not.toMatch(/may still go through/);
    stopDrawing();
    const second = await reloadBehind(kept, CONFIRMED);
    expect(offersPay(second)).toBeNull();
  });
});
