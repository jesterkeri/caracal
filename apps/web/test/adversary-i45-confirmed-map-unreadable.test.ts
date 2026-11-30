// Adversary i45. Goal 3 (a page shows an invoice as open and payable when that is not known; storage that fails any
// individual read or write; a read from an RPC node a ledger behind).
//
// Promise (src/lib/invoices/confirmed.ts: an invoice this browser saw "paid" or "cancelled" is "final ... kept for
// good", because "a read that agreed proves nothing about the next one, which may come from a node still behind and
// show the invoice open"; src/lib/invoices/attempt.ts and docs/decisions.md Codex invoices R10 #1, adversary i41:
// "storage that throws is never taken as no record, which would write over" what it held).
//
// Defect: updateConfirmed (confirmed.ts) writes the shared map from readConfirmed(), which answers {} when
// localStorage.getItem THROWS (a SecurityError, a blocked-storage moment), exactly as it does for "no record". The
// write then stores a map holding only the one entry being kept, so every other invoice's final record (cancelled,
// paid, opened) is wiped by one failed read. A later read from a node still a ledger behind, which shows such an
// invoice open, is believed again: the pay page offers "Use my existing wallet" and Pay for an invoice this browser
// saw paid (and the invoices page offers the pay link and Cancel for one it saw cancelled). The contract still refuses
// a second deposit, so no money moves twice; the page and the passkey prompt it opens are wrong.
//
// Real: the pay page and src/lib/invoices/*, a stateful React (a state change draws again one task later), the shared
// Web Locks stand-in, one localStorage shared by every load. Faked: the network reads (chain.ts), the kit, and
// localStorage.getItem failing once for the confirmed map.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { CONFIRMED_KEY, payKey } from "../src/lib/invoices/confirmed";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF_A = "0123456789abcdef0123456789abcdef";
const REF_B = "fedcba9876543210fedcba9876543210";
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
/** Waits until `ready()` holds (up to 5 s), so a check never races the page drawing. */
async function until(ready: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`never happened: ${what}`);
}
const confirmedMap = (kept: Map<string, string>): Record<string, unknown> => JSON.parse(kept.get(CONFIRMED_KEY) ?? "{}") as Record<string, unknown>;

/** A localStorage over `kept` whose first read of the confirmed map throws, when `failFirstRead` (a transient failure). */
function flakyStorage(kept: Map<string, string>, failFirstRead: boolean) {
  const ls = memoryStorage(kept).localStorage;
  let pending = failFirstRead;
  return {
    getItem: (k: string) => {
      if (k === CONFIRMED_KEY && pending) {
        pending = false;
        throw new DOMException("The operation is insecure.", "SecurityError");
      }
      return ls.getItem(k);
    },
    setItem: ls.setItem,
    removeItem: ls.removeItem,
  };
}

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

/** One load of the pay page for `ref` in this browser; `reads` is what the node this load reaches says. */
async function load(kept: Map<string, string>, ref: string, reads: () => "open" | "paid", failFirstRead = false) {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { localStorage: flakyStorage(kept, failFirstRead) });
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
    view.dom = mod!.default({ split: SPLIT, invoiceRef: ref });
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
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      readInvoice: async () => ({ amount: AMOUNT, status: reads() }),
      findPaymentTx: async () => "d".repeat(64),
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {}, connectWallet: async () => null }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  // The invoice is drawn (paid or open), whichever the page believes.
  await until(() => /Read from the Stellar test network|This invoice is paid/.test(texts(view.dom)), "the invoice drawn");
  return view;
}

describe("adversary i45: a failed read of the confirmed map must not wipe other invoices' final records", () => {
  it("control: a browser that saw invoice A paid, then confirmed invoice B, still treats A as paid on a lagging read", async () => {
    const kept = new Map<string, string>();
    const first = await load(kept, REF_A, () => "paid");
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    await until(() => confirmedMap(kept)[payKey(SPLIT, REF_A)] === "paid", "A's paid record stored");
    stopDrawing();

    const other = await load(kept, REF_B, () => "paid");
    await until(() => confirmedMap(kept)[payKey(SPLIT, REF_B)] === "paid", "B's paid record stored");
    stopDrawing();

    const again = await load(kept, REF_A, () => "open");
    expect(texts(again.dom)).toMatch(/This invoice is paid/);
    expect(enabledButton(again.dom, "Use my existing wallet")).toBeNull();
    expect(texts(other.dom)).toMatch(/This invoice is paid/);
  });

  it("one failed read while B is being kept wipes A's paid record: a lagging read then offers to pay A again", async () => {
    const kept = new Map<string, string>();
    const first = await load(kept, REF_A, () => "paid");
    expect(texts(first.dom)).toMatch(/This invoice is paid/);
    await until(() => confirmedMap(kept)[payKey(SPLIT, REF_A)] === "paid", "A's paid record stored");
    stopDrawing();

    // Another invoice's read of "paid" is kept while one read of the confirmed map fails once (storage hiccup).
    await load(kept, REF_B, () => "paid", true);
    await until(() => confirmedMap(kept)[payKey(SPLIT, REF_B)] === "paid", "B's paid record stored");
    stopDrawing();

    // A moment later the payer opens A's link again; the node this load reaches is a ledger behind and says "open".
    const again = await load(kept, REF_A, () => "open");
    expect(texts(again.dom)).toMatch(/This invoice is paid/);
    expect(enabledButton(again.dom, "Use my existing wallet"), "the page offers a payment for an invoice this browser saw paid").toBeNull();
  });
});

describe("adversary i45: updateConfirmed when the stored map cannot be read", () => {
  it("control: with a readable map, keeping a new entry leaves the others", async () => {
    const kept = new Map<string, string>([[CONFIRMED_KEY, JSON.stringify({ [REF_A]: "cancelled", [payKey(SPLIT, REF_B)]: "paid" })]]);
    vi.stubGlobal("window", { localStorage: flakyStorage(kept, false) });
    const g = await import("../src/lib/invoices/confirmed");
    expect(await g.updateConfirmed("c0ffee", "opened")).toBe(true);
    expect(confirmedMap(kept)).toEqual({ [REF_A]: "cancelled", [payKey(SPLIT, REF_B)]: "paid", c0ffee: "opened" });
  });

  it("one read of the map that throws does not erase the cancelled and paid records it held", async () => {
    const kept = new Map<string, string>([[CONFIRMED_KEY, JSON.stringify({ [REF_A]: "cancelled", [payKey(SPLIT, REF_B)]: "paid" })]]);
    vi.stubGlobal("window", { localStorage: flakyStorage(kept, true) });
    const g = await import("../src/lib/invoices/confirmed");
    await g.updateConfirmed("c0ffee", "opened");
    const stored = confirmedMap(kept);
    expect(stored[REF_A], "the cancelled record of A").toBe("cancelled");
    expect(stored[payKey(SPLIT, REF_B)], "the paid record of B").toBe("paid");
  });
});
