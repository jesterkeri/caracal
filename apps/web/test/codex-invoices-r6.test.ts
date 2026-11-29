// Codex invoices R6 (REVISE, 1 finding, P2): once a list read agreed with a confirmed cancellation (a node caught up
// shows it cancelled), shown() dropped this browser's record of it. The next read, after a refresh or a reload, can
// come from a node still behind, which shows the invoice open: with the record gone, the row was drawn open again,
// with its pay link and Cancel. A cancellation is final on chain (the contract never reopens, pays or recreates a
// cancelled invoice), so the record of a confirmed one is now kept for good. An "opened" is still dropped when a read
// agrees: a lagging read after that is held by the opening's last ledger (opens_by_ledger).
//
// Real: the invoices page and src/lib/invoices/*; faked: the network calls, React state (the hook store of adversary
// i19), localStorage.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import type { Row } from "../src/lib/invoices/rows";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const CONFIRMED_KEY = "caracal.invoiceConfirmed";
const usdc = (n: number) => BigInt(Math.round(n * 1e7));

type El = { props?: { children?: unknown; onClick?: () => unknown; disabled?: boolean } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ");
}
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
function button(node: unknown, text: string): El | null {
  let found: El | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onClick === "function" && texts(el.props.children).includes(text)) found = el;
  });
  return found;
}
const settle = () => new Promise((r) => setTimeout(r, 10));

const hook = { i: 0 };
function statefulReact(initial: unknown[]) {
  const slots: unknown[] = [...initial];
  hook.i = 0;
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = hook.i++;
        if (!(at in slots) || slots[at] === undefined) slots[at] = typeof init === "function" ? (init as () => unknown)() : init;
        return [slots[at], (v: unknown) => void (slots[at] = typeof v === "function" ? (v as (p: unknown) => unknown)(slots[at]) : v)];
      },
      useEffect: () => {},
    };
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.doUnmock("@/lib/invoices/chain");
  vi.doUnmock("@/lib/invoices/details");
  vi.doUnmock("@/lib/invoices/rows");
  vi.doUnmock("@/lib/auth/wallet-binding");
  vi.doUnmock("@/lib/supabase/client");
  vi.resetModules();
});

/** The invoice read open at ledger 1000, by a node still behind the cancellation. */
const openRow = (): Row =>
  ({ invoice_ref: REF, split: SPLIT, client_name: "Ada Ltd", description: "Logo", created_at: "2026-11-27T10:00:00Z", opens_by_ledger: 900, chain: { amount: usdc(150), status: "open" }, txHash: null, readAt: 1000 }) as Row;

async function invoicesPage(store: Map<string, string>, read: () => Row) {
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test" },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  });
  statefulReact([{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [openRow()] }]);
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    // The cancellation this tab presses is refused before sending (nothing changes); it is only a way to make the page read the list.
    return { ...actual, readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }), cancelInvoice: async () => ({ kind: "done", hash: "b".repeat(64) }) };
  });
  vi.doMock("@/lib/invoices/details", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/details")), listDetails: async () => [] }));
  vi.doMock("@/lib/invoices/rows", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/rows")), loadRows: async () => [read()] }));
  vi.doMock("@/lib/auth/wallet-binding", () => ({ browserStore: {}, mayRestoreWallet: async () => true }));
  const auth = { getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }), getSession: async () => ({ data: { session: {} } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: async () => ({ rpc: { getLatestLedger: async () => ({ sequence: 1000 }) }, connectWallet: async () => ({ contractId: WALLET }) }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const mod = await import("../src/app/invoices/page");
  return { draw: () => ((hook.i = 0), mod.default()) };
}

const cancelledRow = (): Row => ({ ...openRow(), chain: { amount: usdc(150), status: "cancelled" }, readAt: 1010 }) as Row;

describe("Codex invoices R6: a confirmed cancellation stays known after a read agreed with it", () => {
  it("a reload whose read comes from a node still behind does not draw the cancelled invoice open", async () => {
    const store = new Map<string, string>();
    const first = await invoicesPage(store, cancelledRow); // the read after the press comes from a node caught up
    await button(first.draw(), "Cancel invoice")!.props!.onClick!();
    await settle();
    expect(texts(first.draw())).toContain("Invoice cancelled. Its pay link no longer works.");
    await settle();

    // The page is opened again; its read comes from a node a ledger behind, which shows the invoice open.
    vi.doUnmock("react");
    vi.resetModules();
    const again = await invoicesPage(store, openRow);
    const tree = again.draw();
    expect(texts(tree)).not.toContain("Copy pay link");
    expect(button(tree, "Cancel invoice")).toBeNull();
    expect(texts(tree)).toContain("Cancelled. The network has not shown it yet");
  });

  it("control: a confirmed opening is still dropped once a read agrees", async () => {
    const store = new Map([[CONFIRMED_KEY, JSON.stringify({ [REF]: "opened" })]]);
    const { updateConfirmed, confirmedOf } = await import("../src/lib/invoices/confirmed");
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
    expect(await updateConfirmed(REF, null, "opened")).toBe(true);
    expect(confirmedOf(REF)).toBeNull();
  });
});
