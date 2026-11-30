// Adversary i29. Goal 3 (a page shows an invoice as open, with its pay link and Cancel, when this browser has already
// seen it paid; a reload read by an RPC node a ledger behind).
//
// Promise (docs/decisions.md, Codex invoices R6 and adversary i27: "paid is final on chain (the contract never unpays
// an invoice or creates one again under a used ref)"; src/lib/invoices/confirmed.ts: "Both are final and kept for
// good ... a later read showing it open comes from a node still behind"; standing rule: a page never claims an outcome
// it does not know): once this browser has seen an invoice paid, a later read that shows it open does not make the
// invoices page say "Open, waiting for payment" or offer "Copy pay link" and "Cancel invoice".
//
// Defect: the invoices page keeps this record for a cancellation (R6) and the pay page keeps it for a payment (i27,
// i28, under `pay:<split>:<ref>` in the same confirmed map), but the invoices page keeps nothing for a paid invoice and
// does not read the pay page's record. A list read that shows the invoice paid is drawn, then forgotten; the next
// list read (a reload whose node is a ledger behind) draws it open, with its pay link and Cancel. Both the
// invoices page's own earlier read and a payment this browser saw on the pay page are shown below.
// (The contract refuses a cancel of a paid invoice, so no money moves; the owner is told the wrong status.)
//
// Real: the invoices page (shown(), heldNow()) and src/lib/invoices/*. Faked: the network, kit, supabase client, the
// list read, and a small stateful React (the harness of adversary-i26-row-model).
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { payKey } from "../src/lib/invoices/confirmed";
import type { Row } from "../src/lib/invoices/rows";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const CONFIRMED_KEY = "caracal.invoiceConfirmed";
const usdc = (n: number) => BigInt(Math.round(n * 1e7));

type El = { key?: string | null; props?: { children?: unknown; onClick?: () => unknown } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ");
}
function articles(node: unknown): El[] {
  const found: El[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n !== "object" || n === null) return;
    if ((n as { type?: unknown }).type === "article") found.push(n as El);
    walk((n as El).props?.children);
  };
  walk(node);
  return found;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let stopDrawing = () => {};
afterEach(() => {
  stopDrawing();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding", "@/lib/supabase/client"]) vi.doUnmock(m);
  vi.resetModules();
});

/** One load of the invoices page in a browser whose localStorage is `store`; its list read answers `rows`. */
async function load(rows: Row[], store: Map<string, string>) {
  stopDrawing();
  vi.resetModules();
  vi.stubGlobal("navigator", { locks: (globalThis.navigator as { locks?: unknown }).locks, clipboard: { writeText: async () => {} } });
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test", reload: vi.fn() },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  });
  const slots: unknown[] = [];
  let hook = 0;
  let mounted = false;
  let mod: { default: () => unknown } | undefined = undefined;
  const view = { dom: null as unknown };
  let stopped = false;
  stopDrawing = () => {
    stopped = true;
  };
  const draw = () => {
    if (stopped) return;
    hook = 0;
    view.dom = mod!.default();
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
  vi.doMock("@/lib/invoices/chain", async () => ({
    ...(await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain")),
    readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
  }));
  vi.doMock("@/lib/invoices/details", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/details")), listDetails: async () => [] }));
  vi.doMock("@/lib/invoices/rows", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/rows")), loadRows: async () => rows }));
  vi.doMock("@/lib/auth/wallet-binding", () => ({ browserStore: {}, mayRestoreWallet: async () => true }));
  const auth = { getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }), getSession: async () => ({ data: { session: {} } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({
    HTTPS_RPC_REQUIRED: "https required",
    getKit: async () => ({ rpc: { getLatestLedger: async () => ({ sequence: 1000 }) }, connectWallet: async () => ({ contractId: WALLET }) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  mod = await import("../src/app/invoices/page");
  draw();
  await wait(300);
  return view;
}

const row = (status: "open" | "paid", readAt: number): Row =>
  ({
    invoice_ref: REF,
    split: SPLIT,
    client_name: "Ada Ltd",
    description: "Logo",
    created_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    opens_by_ledger: 800,
    chain: { amount: usdc(150), status },
    txHash: status === "paid" ? "d".repeat(64) : null,
    readAt,
  }) as Row;

const card = (view: { dom: unknown }) => texts(articles(view.dom)[0]);

describe("adversary i29: an invoice this browser saw paid is not drawn open by a later, lagging read", () => {
  it("control: a browser that has never seen it paid draws an open read as open, with its pay link and Cancel", async () => {
    const view = await load([row("open", 1000)], new Map());
    expect(card(view)).toContain("Open, waiting for payment");
    expect(card(view)).toContain("Copy pay link");
    expect(card(view)).toContain("Cancel invoice");
  });

  it("control: the read that shows it paid draws it Paid with neither", async () => {
    const view = await load([row("paid", 1010)], new Map());
    expect(card(view)).toContain("Paid");
    expect(card(view)).not.toContain("Copy pay link");
    expect(card(view)).not.toContain("Cancel invoice");
  });

  it("this page read the invoice paid; after a reload a node a ledger behind reads it open: it is not drawn open", async () => {
    const store = new Map<string, string>();
    const first = await load([row("paid", 1010)], store);
    expect(card(first)).toContain("Paid");

    const second = await load([row("open", 1005)], store);
    const text = card(second);
    expect(text, "an invoice this browser read paid is drawn open: " + text.slice(0, 200)).not.toContain("Open, waiting for payment");
    expect(text).not.toContain("Copy pay link");
    expect(text).not.toContain("Cancel invoice");
  });

  it("the pay page of this browser saw the invoice paid (its record, pay:<split>:<ref>); the invoices page does not draw it open", async () => {
    const store = new Map<string, string>([[CONFIRMED_KEY, JSON.stringify({ [payKey(SPLIT, REF)]: "paid" })]]);
    const view = await load([row("open", 1005)], store);
    const text = card(view);
    expect(text, "an invoice this browser read paid is drawn open: " + text.slice(0, 200)).not.toContain("Open, waiting for payment");
    expect(text).not.toContain("Copy pay link");
    expect(text).not.toContain("Cancel invoice");
  });
});
