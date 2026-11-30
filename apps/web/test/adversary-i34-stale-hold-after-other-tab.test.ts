// Adversary i34. Goal 3 and 4 (a page claims something it does not know; a hold with no reason left).
//
// Promise (docs/decisions.md Codex invoices R3 #1 and R4 #1: a payment's last ledger is "kept in this browser before
// sending, removed on a certain outcome, and while kept Pay is held back on every copy of the page"; "A record is
// removed only by its own attempt once its outcome is certain"; pay-client.tsx PENDING_TEXT: "An earlier payment of
// this invoice from this browser may still go through"): once another tab's attempt has ended with a certain outcome
// and its record is gone from storage, a tab that was held for it is not held any more after "Check again", and it does
// not keep saying that a payment "may still go through" when none can.
//
// Defect: a tab held for another tab's attempt keeps that attempt's last ledger in its own state (`pending`). When the
// other tab then ends the attempt as certain (the payer closed the passkey prompt: nothing was sent), the record is
// removed, but this tab still holds Pay back. "Check again" finds no record (`checked` is null), falls back to its own
// copy, and settles only once the network is read past the old last ledger, about 5 minutes later. Until then it says a
// payment may still go through, and Pay stays disabled, for a payment that cannot land.
//
// Real: the pay page and src/lib/invoices/*, a stateful React (a state change draws again one task later), a
// localStorage shared by both tabs. Faked: the network reads (chain.ts), the kit and the payment's outcome (the harness
// of adversary-i28-paid-read-drops-attempt).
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
/** Waits until `ok()` holds (the page drew what is checked), or fails after 10 s. */
async function until(what: string, ok: () => boolean) {
  const end = Date.now() + 10_000;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`never drawn: ${what}`);
    await wait(5);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.doUnmock("@/lib/invoices/chain");
  vi.resetModules();
});

/** One tab of the pay page over the shared storage. `pay` is what a payment sent from it does. */
async function load(kept: Map<string, string>, pay: () => Promise<unknown>) {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { localStorage: memoryStorage(kept).localStorage });
  const slots: unknown[] = [];
  let hook = 0;
  let mounted = false;
  let mod: { default: (p: { split: string; invoiceRef: string }) => unknown } | undefined = undefined;
  const view = { dom: null as unknown };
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
      // The network is at ledger 1001: not past the last ledger (1060) of a payment sent at 1000.
      readInvoiceAt: async () => ({ invoice: { amount: AMOUNT, status: "open" }, ledger: 1001 }),
      readUsdcBalance: async () => BigInt(10_000_000_000),
      findPaymentTx: async () => null,
      payInvoice: async () => pay(),
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {}, connectWallet: async () => ({ contractId: PAYER }) }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  await until("the invoice", () => /Pay an invoice/.test(texts(view.dom)) && /USDC/.test(texts(view.dom)));
  return view;
}

async function connect(view: { dom: unknown }) {
  await enabledButton(view.dom, "Use my existing wallet")!.props!.onClick!();
  await until("the connected wallet", () => /Paying from/.test(texts(view.dom)));
}

/**
 * Presses the button and waits for its handler to finish. Every state change it made scheduled a draw one timer ahead of
 * the timer waited on here, so the page has drawn its last state when this returns.
 */
async function pressAndDraw(view: { dom: unknown }, text: string) {
  await enabledButton(view.dom, text)!.props!.onClick!();
  await wait(0);
  await wait(0);
}

const offersPay = (view: { dom: unknown }) => enabledButton(view.dom, "Pay 150.00 USDC");

/**
 * Tab 1 presses Pay and its payment waits on the passkey prompt (its record is kept). Tab 2 is opened meanwhile and
 * is held for it. Then tab 1's payer closes the prompt: nothing was sent, and tab 1 removes the record.
 */
async function otherTabEndsItsAttempt(ends: boolean) {
  const kept = new Map<string, string>();
  let closePrompt = () => {};
  const prompt = new Promise<void>((r) => (closePrompt = r));
  const first = await load(kept, () => prompt.then(() => ({ kind: "not-sent", message: "The passkey prompt was closed." })));
  await connect(first);
  void enabledButton(first.dom, "Pay 150.00 USDC")!.props!.onClick!();
  await until("the first tab's record", () => kept.has(PAY_KEY));

  const second = await load(kept, async () => ({ kind: "done", hash: "d".repeat(64) }));
  // Tab 2 reads the record at load: it is held for tab 1's payment.
  await until("tab 2 held", () => /may still go through/.test(texts(second.dom)));
  await connect(second);
  expect(offersPay(second), "control: tab 2 is held while tab 1's payment is on its way").toBeNull();

  if (ends) {
    closePrompt();
    await until("tab 1's record gone", () => !kept.has(PAY_KEY));
    await until("tab 1's notice", () => /This payment was not made/.test(texts(first.dom)));
  }
  return { kept, second };
}

describe("adversary i34: a tab held for another tab's payment, after that payment ended as not sent", () => {
  it("control: while the other tab's payment is still on its way, Check again keeps Pay held", async () => {
    const { second } = await otherTabEndsItsAttempt(false);
    await pressAndDraw(second, "Check again");
    expect(offersPay(second)).toBeNull();
  });

  it("once the other tab's record is gone, Check again does not keep Pay held or say a payment may still go through", async () => {
    const { kept, second } = await otherTabEndsItsAttempt(true);
    expect(kept.has(PAY_KEY), "no record is left in storage").toBe(false);
    await pressAndDraw(second, "Check again");
    const shown = texts(second.dom);
    expect(shown, "tab 2 after Check again, with no record in storage and the invoice open").not.toMatch(/may still go through/);
    expect(offersPay(second), "Pay offered once nothing can land: " + shown.slice(0, 400)).not.toBeNull();
  });
});
