// Adversary i37. Goal 3 (a page claims something it does not know), pay page and owner's Cancel.
//
// Promise (adversary i36 and docs/decisions.md Codex invoices R6, adversary i11; src/lib/invoices/confirmed.ts header:
// "A read right after (an RPC node a ledger behind) can still show the invoice missing or open"; standing rule: a page
// never claims an outcome it does not know). A node that does not show an invoice is not proof the invoice does not
// exist: it may be a ledger behind the node that opened it. i36 fixed that for the pay page's own read.
//
// Defect: the same flat claim still reaches the person through the contract's error text. src/lib/invoices/errors.ts
// SPLIT_ERRORS[10] is "This invoice does not exist on chain.", and sendCall (chain.ts) puts it in a not-sent outcome when
// the kit's own simulation (its RPC node, which can be another node behind a load balancer) answers UnknownInvoice.
// The pay page then shows "This payment was not made. This invoice does not exist on chain." under the very invoice
// its fresh read has just drawn as open with its amount; the owner's Cancel says the same on a row drawn open. Every other
// split error is monotone (paid, cancelled, exists, amount mismatch stay true), so only #10 can be false a moment later.
//
// Real: src/lib/invoices/chain.ts (payInvoice, cancelInvoice, sendCall), errors.ts, the pay page (pay-client.tsx) with a
// stateful React (a state change draws again one task later), attempt.ts with the repo's Web Locks stand-in and a
// localStorage in memory. Faked: the network reads (chain.ts reads), contract.AssembledTransaction.build (the kit's
// simulation, answering UnknownInvoice as the contract does: the error text is the format of invoice-chain.test.ts), the kit.
import { contract } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { cancelInvoice, payInvoice } from "../src/lib/invoices/chain";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const PAYER = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const AMOUNT = BigInt(1_500_000_000);

const unknownInvoice = (n: number) =>
  `HostError: Error(Contract, #${n})\n\nEvent log (newest first):\n 0: [Diagnostic Event] contract:${SPLIT}, topics:[error, Error(Contract, #${n})], data:"..."`;

type El = { props?: { children?: unknown; onClick?: () => unknown } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ").replace(/\s+/g, " ");
}
function click(node: unknown, text: string): () => unknown {
  let found: (() => unknown) | null = null;
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n !== "object" || n === null) return;
    const el = n as El;
    if (!found && typeof el.props?.onClick === "function" && texts(el.props.children).includes(text)) found = el.props.onClick;
    walk(el.props?.children);
  };
  walk(node);
  if (!found) throw new Error(`no button "${text}"`);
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

/** A kit whose own simulation (the node it asks) answers with the contract error `text`. */
function kitSimulating(text: string) {
  vi.spyOn(contract.AssembledTransaction, "build").mockResolvedValue({ simulation: { error: text } } as never);
  const signAndSubmit = vi.fn();
  return { kit: { rpc: {}, signAndSubmit } as never, signAndSubmit };
}

describe("adversary i37: the contract's 'unknown invoice' error is a lagging node's word, not a fact", () => {
  it("control: a split error that stays true (#11, amount mismatch) is not sent and keeps its words", async () => {
    const { kit, signAndSubmit } = kitSimulating(unknownInvoice(11));
    const out = await payInvoice(kit, SPLIT, PAYER, AMOUNT, REF, 1060);
    expect(out).toMatchObject({ kind: "not-sent", message: expect.stringMatching(/does not match the invoice/) });
    expect(signAndSubmit).not.toHaveBeenCalled();
  });

  it("a payment the kit's node refuses as 'unknown invoice' is not sent, and does not claim the invoice does not exist", async () => {
    const { kit, signAndSubmit } = kitSimulating(unknownInvoice(10));
    const out = await payInvoice(kit, SPLIT, PAYER, AMOUNT, REF, 1060);
    expect(out.kind).toBe("not-sent");
    expect(signAndSubmit).not.toHaveBeenCalled();
    expect((out as { message: string }).message, "the payer is told: " + (out as { message: string }).message).not.toMatch(/does not exist/i);
  });

  it("a cancellation the kit's node refuses as 'unknown invoice' does not claim the invoice does not exist", async () => {
    const { kit } = kitSimulating(unknownInvoice(10));
    const out = await cancelInvoice(kit, SPLIT, REF, 1060);
    expect(out.kind).toBe("not-sent");
    expect((out as { message: string }).message, "the owner is told: " + (out as { message: string }).message).not.toMatch(/does not exist/i);
  });

  it("the pay page does not say the invoice does not exist beside the invoice its own fresh read drew as open", async () => {
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("window", { localStorage: memoryStorage().localStorage });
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
    // The page's own reads (one node) say the invoice is open; the real payInvoice and sendCall are kept.
    vi.doMock("@/lib/invoices/chain", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
      return {
        ...actual,
        latestLedger: async () => 1000,
        readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
        readInvoice: async () => ({ amount: AMOUNT, status: "open" as const }),
        readInvoiceAt: async () => ({ invoice: { amount: AMOUNT, status: "open" as const }, ledger: 1000 }),
        readUsdcBalance: async () => BigInt(10_000_000_000),
        findPaymentTx: async () => null,
      };
    });
    // The kit's node, behind, answers UnknownInvoice in its simulation.
    vi.spyOn(contract.AssembledTransaction, "build").mockResolvedValue({ simulation: { error: unknownInvoice(10) } } as never);
    const signAndSubmit = vi.fn();
    vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ rpc: {}, signAndSubmit, connectWallet: async () => ({ contractId: PAYER }) }) }));
    mod = await import("../src/app/pay/[split]/[ref]/pay-client");
    draw();
    await until("the invoice", () => /150\.00 USDC/.test(texts(view.dom)));
    click(view.dom, "Use my existing wallet")();
    await until("the Pay button", () => /Paying from/.test(texts(view.dom)));
    click(view.dom, "Pay 150.00 USDC")();
    await until("the payment's answer", () => /This payment was not made/.test(texts(view.dom)));
    const shown = texts(view.dom);
    expect(signAndSubmit).not.toHaveBeenCalled();
    // The invoice, as this page's own read drew it, is still there with its amount.
    expect(shown).toMatch(/150\.00 USDC/);
    expect(shown, "the page: " + shown).not.toMatch(/does not exist/i);
  });
});
