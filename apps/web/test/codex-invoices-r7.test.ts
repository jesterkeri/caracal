// Codex invoices R7 (REVISE, 1 finding, P2): when a cancellation went through but this browser refused to store its
// terminal confirmation, the cancellation record (the fallback) rightly stayed, but shown() removed it as soon as a
// caught-up read showed the invoice cancelled. After a reload, a read from a node still behind showed it open, and with
// neither record nor confirmation the page offered the cancelled invoice's pay link and Cancel again. The record now
// goes only once the "cancelled" confirmation is stored; while storage refuses it, the record stays and holds the row.
//
// Real: the invoices page and src/lib/invoices/*; faked: the network calls, React state (the hook store of adversary
// i19), localStorage (which can refuse the confirmation key, as a full or blocked browser does).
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

async function invoicesPage(store: Map<string, string>, read: () => Row, refuse = false) {
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test" },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => {
        if (refuse && k === CONFIRMED_KEY) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        store.set(k, v);
      }, removeItem: (k: string) => void store.delete(k) },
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

async function cancelThenReloadBehind(refuse: boolean) {
  const store = new Map<string, string>();
  const first = await invoicesPage(store, cancelledRow, refuse); // the read after the press comes from a node caught up
  await button(first.draw(), "Cancel invoice")!.props!.onClick!();
  await settle();
  first.draw();
  await settle();
  // The page is opened again; its read comes from a node still behind, which shows the invoice open.
  vi.doUnmock("react");
  vi.resetModules();
  const again = await invoicesPage(store, openRow, refuse);
  return again.draw();
}

describe("Codex invoices R7: a cancellation whose confirmation could not be stored stays held", () => {
  it("storage refusing the confirmation: a reload read from a node behind offers neither the pay link nor Cancel", async () => {
    const tree = await cancelThenReloadBehind(true);
    expect(texts(tree)).not.toContain("Copy pay link");
    expect(button(tree, "Cancel invoice")).toBeNull();
  });

  it("control: with storage working, the stored confirmation holds the row as cancelled", async () => {
    const tree = await cancelThenReloadBehind(false);
    expect(texts(tree)).not.toContain("Copy pay link");
    expect(texts(tree)).toContain("Cancelled. The network has not shown it yet");
  });
});

describe("Codex invoices R7 (lower-impact note): Cancel reads the confirmation again at the press", () => {
  it("a cancellation another tab confirmed after this row was drawn is not sent again", async () => {
    const store = new Map<string, string>();
    const page = await invoicesPage(store, openRow);
    const tree = page.draw(); // drawn open, with Cancel
    store.set(CONFIRMED_KEY, JSON.stringify({ [REF]: "cancelled" })); // another tab confirms it
    const sent = vi.spyOn(await import("../src/lib/invoices/chain"), "cancelInvoice");
    await button(tree, "Cancel invoice")!.props!.onClick!();
    await settle();
    expect(sent).not.toHaveBeenCalled();
    expect(texts(page.draw())).toContain("This invoice was cancelled. Its pay link no longer works.");
  });
});
