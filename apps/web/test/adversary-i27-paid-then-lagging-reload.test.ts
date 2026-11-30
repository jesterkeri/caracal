// Adversary i27. Goal 3 (a page shows an invoice as open and payable when that is not known; records the app leaves in
// storage across a reload; a read from an RPC node a ledger behind).
//
// Promise (docs/decisions.md Codex invoices R6, adversary i11, i19, i23: "a read that agreed proves nothing about the
// next one, which may come from a node still behind"; apps/web/src/app/pay/[split]/[ref]/pay-client.tsx: a page never
// claims an outcome it does not know): what this browser saw confirmed on chain is not contradicted by a later read
// from a node that has not caught up. The invoices page keeps what it saw confirmed (confirmed.ts); the pay page does not.
//
// Defect: a payment lands ("done"), the page removes its own record (endAttempt) and keeps nothing else. The payer
// reloads, or opens the link again, a moment later; the RPC node the read reaches is a ledger behind and still says
// "open". The page then offers "Pay 150.00 USDC" for an invoice this browser has just seen paid. (The contract refuses
// a second deposit, so no money moves twice; the page and the passkey prompt it opens are wrong.)
//
// Real: the pay page and src/lib/invoices/*, a stateful React (a state change draws again one task later), a
// localStorage shared by both loads. Faked: the network reads (chain.ts), the kit and the payment's outcome.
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

/**
 * One load of the pay page in this browser. `reads` answers every invoice read: the chain's status, as the node this
 * load reaches says. `outcome` is what a payment sent from this load comes back as.
 */
async function load(kept: Map<string, string>, reads: () => "open" | "paid", outcome?: unknown, refuseKey?: string) {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const ls = memoryStorage(kept).localStorage;
  const store = refuseKey
    ? {
        getItem: (k: string) => ls.getItem(k),
        removeItem: (k: string) => ls.removeItem(k),
        setItem: (k: string, v: string) => {
          if (k === refuseKey) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
          ls.setItem(k, v);
        },
      }
    : ls;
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
      // The node this load reaches is at ledger 1001 and reads the invoice as `reads()` says.
      readInvoiceAt: async () => ({ invoice: { amount: AMOUNT, status: reads() }, ledger: 1001 }),
      readUsdcBalance: async () => BigInt(10_000_000_000),
      findPaymentTx: async () => HASH,
      payInvoice: async () => outcome,
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {}, connectWallet: async () => ({ contractId: PAYER }) }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  await wait(60);
  return view;
}

/** Connects the payer's wallet on a loaded page. */
async function connect(view: { dom: unknown }) {
  await enabledButton(view.dom, "Use my existing wallet")!.props!.onClick!();
  await wait(60);
}

describe("adversary i27: a payment this browser saw land, then a reload read by a node a ledger behind", () => {
  it("control: a fresh browser that reads the invoice open offers Pay", async () => {
    const view = await load(new Map(), () => "open");
    await connect(view);
    expect(enabledButton(view.dom, "Pay 150.00 USDC")).not.toBeNull();
  });

  it("control: the payment lands and the page says the invoice is paid", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "paid" = "open";
    const view = await load(kept, () => status, { kind: "done", hash: HASH });
    await connect(view);
    await enabledButton(view.dom, "Pay 150.00 USDC")!.props!.onClick!();
    status = "paid";
    await wait(60);
    expect(texts(view.dom)).toMatch(/This invoice is paid/);
  });

  it("after a payment landed, a reload whose node still reads open does not offer Pay again", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "paid" = "open";
    const first = await load(kept, () => status, { kind: "done", hash: HASH });
    await connect(first);
    await enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
    status = "paid";
    await wait(60);
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    stopDrawing();

    // The payer reloads a moment later: same browser storage, a node that has not caught up still says "open".
    const second = await load(kept, () => "open");
    // Connect where the page still offers it (a page that knows the invoice is paid offers neither connecting nor Pay;
    // this step was unconditional in the adversary's original and is the one change to its test, disclosed in decisions).
    if (enabledButton(second.dom, "Use my existing wallet")) await connect(second);
    expect(texts(second.dom)).toMatch(/This invoice is paid/);
    const offered = enabledButton(second.dom, "Pay 150.00 USDC");
    expect(offered, "the page offers Pay for an invoice this browser saw paid: " + texts(second.dom).replace(/\s+/g, " ").slice(0, 300)).toBeNull();
  });

  // Added with the fix (not the adversary's): the record of the landed payment is kept when "paid" cannot be stored,
  // and a "paid" this browser only read (it did not pay) is remembered too.
  it("storage refuses the paid record: the payment's own record stays, so a lagging reload still holds back Pay", async () => {
    const kept = new Map<string, string>();
    let status: "open" | "paid" = "open";
    const first = await load(kept, () => status, { kind: "done", hash: HASH }, "caracal.invoiceConfirmed");
    await connect(first);
    await enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
    status = "paid";
    await wait(60);
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    stopDrawing();
    const second = await load(kept, () => "open", undefined, "caracal.invoiceConfirmed");
    if (enabledButton(second.dom, "Use my existing wallet")) await connect(second);
    expect(texts(second.dom)).toMatch(/An earlier payment of this invoice from this browser may still go through/);
    await enabledButton(second.dom, "Pay 150.00 USDC")?.props?.onClick?.();
    await wait(60);
    expect(texts(second.dom)).not.toMatch(/Paying\. Approve it/);
  });

  it("a browser that only read the invoice paid does not offer Pay when a later read lags", async () => {
    const kept = new Map<string, string>();
    const first = await load(kept, () => "paid");
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    stopDrawing();
    const second = await load(kept, () => "open");
    expect(texts(second.dom)).toMatch(/This invoice is paid/);
    expect(enabledButton(second.dom, "Use my existing wallet")).toBeNull();
    expect(enabledButton(second.dom, "Pay 150.00 USDC")).toBeNull();
  });
});
