// Adversary i36. Goal 3 (a page claims something it does not know), pay page.
//
// Promise (docs/decisions.md Codex invoices R6 and adversary i11, src/lib/invoices/confirmed.ts header: "A read right
// after (an RPC node a ledger behind) can still show the invoice missing or open"; src/lib/invoices/rows.ts: the owner's
// page calls an entry the chain does not show "Not opened on chain" only once the network has been read past the last
// ledger its opening could land at, and otherwise says it "may still appear"; standing rule: a page never claims an
// outcome it does not know). A read that shows an invoice missing is not proof it does not exist: the node may be behind.
//
// Defect: the pay page turns any read that shows the invoice missing (readInvoice resolves null) into the flat statement
// "This invoice does not exist on Stellar." The payer's node can be a ledger behind the owner's, so a link opened within
// seconds of the owner's "Invoice opened" says the invoice does not exist, when it does and the next read shows it. The pay
// page has no proof available (it never reads the owner's saved details or their last ledger), so it can only say that
// the invoice was not found just now.
//
// Real: the pay page (pay-client.tsx) and src/lib/invoices/*, a stateful React (a state change draws again one task
// later), a localStorage in memory. Faked: the network reads (chain.ts), the kit. The read that shows the invoice missing
// is the lagging node; the second read, after a reload, shows it open.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const AMOUNT = BigInt(1_500_000_000);

type El = { props?: { children?: unknown } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ").replace(/\s+/g, " ");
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

/** The pay page as a payer's browser draws it once the read `invoice` (what the node says right now) has answered. */
async function open(invoice: { amount: bigint; status: "open" } | null) {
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
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      latestLedger: async () => 1000,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      readInvoice: async () => invoice,
      readInvoiceAt: async () => ({ invoice, ledger: 1000 }),
      readUsdcBalance: async () => BigInt(10_000_000_000),
      findPaymentTx: async () => null,
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {} }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  await until("the read's answer", () => /Pay an invoice/.test(texts(view.dom)) && !/Reading the invoice from Stellar/.test(texts(view.dom)));
  return view;
}

describe("adversary i36: the pay page and a read that shows the invoice missing", () => {
  it("control: a read that shows the invoice open draws its amount and offers connecting a wallet", async () => {
    const view = await open({ amount: AMOUNT, status: "open" });
    const shown = texts(view.dom);
    expect(shown).toMatch(/150\.00 USDC/);
    expect(shown).toMatch(/Use my existing wallet/);
  });

  it("a read that shows the invoice missing does not say it does not exist (a node a ledger behind shows the same)", async () => {
    const view = await open(null);
    const shown = texts(view.dom);
    expect(shown, "the page after a read that shows the invoice missing: " + shown).not.toMatch(/does not exist/i);
  });
});
