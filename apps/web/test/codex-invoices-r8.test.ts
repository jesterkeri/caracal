// Codex invoices R8 (REVISE, 2 findings, P2).
// #1: a cancellation whose outcome was unknown, then a list read showing the invoice PAID: shown() removed the
// cancellation record (the only fallback) without waiting for the shared "paid" record to be stored, so with storage
// refusing it, a reload whose node is still behind drew the paid invoice open with Copy pay link and Cancel. The record
// now goes only once "paid" is stored, as the cancelled path does since R7.
// #2: a cancellation confirmed on the owner page was kept under the bare ref only, which the pay page never reads, so
// a pay link opened next in the same browser, on a node still behind, could offer Pay. The owner page now also keeps
// the shared pay:<split>:<ref> record (which the pay page treats as final, adversary i28's tests).
// Also from R8: a second Create press in the same task, before the busy state is drawn, does not open a second invoice.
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
const outcome: { now: unknown } = { now: { kind: "done", hash: "b".repeat(64) } };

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
    return { ...actual, readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }), cancelInvoice: async () => outcome.now };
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

const paidRow = (): Row => ({ ...openRow(), chain: { amount: usdc(150), status: "paid" }, readAt: 1010 }) as Row;

/** Cancel with an unknown outcome, the next list read shows the invoice paid, then a reload reads a node still behind. */
async function unknownCancelThenPaidThenBehind(refuse: boolean) {
  outcome.now = { kind: "unknown", message: "The network did not answer in time." };
  const store = new Map<string, string>();
  const first = await invoicesPage(store, paidRow, refuse);
  await button(first.draw(), "Cancel invoice")!.props!.onClick!();
  await settle();
  first.draw();
  await settle();
  vi.doUnmock("react");
  vi.resetModules();
  const again = await invoicesPage(store, openRow, refuse);
  return again.draw();
}

describe("Codex invoices R8 #1: a paid read keeps the cancellation record until 'paid' is stored", () => {
  it("storage refusing the paid record: a reload read from a node behind offers neither the pay link nor Cancel", async () => {
    const tree = await unknownCancelThenPaidThenBehind(true);
    expect(texts(tree)).not.toContain("Copy pay link");
    expect(button(tree, "Cancel invoice")).toBeNull();
  });

  it("control: with storage working, the stored paid record draws the invoice paid", async () => {
    const tree = await unknownCancelThenPaidThenBehind(false);
    expect(texts(tree)).not.toContain("Copy pay link");
    expect(button(tree, "Cancel invoice")).toBeNull();
  });
});

describe("Codex invoices R8 #2: a cancellation confirmed on the owner page is shared with the pay page", () => {
  it("after Cancel goes through and the next read comes from a node still behind, the shared pay:<split>:<ref> record says cancelled", async () => {
    outcome.now = { kind: "done", hash: "b".repeat(64) };
    const store = new Map<string, string>();
    const page = await invoicesPage(store, openRow);
    await button(page.draw(), "Cancel invoice")!.props!.onClick!();
    await settle();
    const kept = JSON.parse(store.get(CONFIRMED_KEY) ?? "{}") as Record<string, string>;
    expect(kept[`pay:${SPLIT}:${REF}`]).toBe("cancelled");
    expect(kept[REF]).toBe("cancelled");
  });
});
