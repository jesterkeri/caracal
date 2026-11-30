// Codex invoices R8 (a note beside its two findings): two Create presses in the same task, before the busy state is
// drawn, each made a new invoice ref, so the contract's duplicate-ref check could not stop two invoices being opened.
// A press while one is still being prepared is now ignored. Harness from adversary i5 (React state faked, the network
// calls faked; the page's own create code is real).
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);

type El = { props?: { children?: unknown; onClick?: () => unknown; onSubmit?: (e: { preventDefault(): void }) => unknown } };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
function submit(node: unknown): () => unknown {
  let found: (() => unknown) | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onSubmit === "function") found = () => el.props!.onSubmit!({ preventDefault() {} });
  });
  if (!found) throw new Error("no form");
  return found;
}
const settle = () => new Promise((r) => setTimeout(r, 10));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/supabase/client", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding"]) vi.doUnmock(m);
  vi.resetModules();
});

type Row = { invoice_ref: string; split: string; client_name: string; description: string; created_at: string; chain: unknown; txHash: string | null };
const ready = (rows: Row[]) => ({ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows });

/**
 * States, in order: load, amount, client, description, busy, notice, copied.
 * `chainSays`: what the chain read finds for the new invoice when the list is rebuilt (null: no such invoice yet).
 */
async function render(states: unknown[], o: { outcome?: unknown; chainSays?: null; refs?: string[] } = {}) {
  const setters: { i: number; v: unknown }[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [at < states.length ? states[at] : init, (v: unknown) => setters.push({ i: at, v })];
      },
      useEffect: () => {},
    };
  });
  const removed: string[] = [];
  const created: string[] = [];
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      createInvoice: async (_kit: unknown, _split: string, ref: string) => (created.push(ref), o.outcome),
    };
  });
  vi.doMock("@/lib/invoices/details", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/details")>("../src/lib/invoices/details");
    return {
      ...actual,
      listDetails: async () => [],
      saveDetails: async () => {},
      deleteDetails: async (_db: unknown, ref: string) => void removed.push(ref),
    };
  });
  vi.doMock("@/lib/invoices/rows", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/rows")>("../src/lib/invoices/rows");
    // The rebuilt list: the invoice just attempted is saved in the details, and the chain has nothing for it yet.
    return {
      ...actual,
      loadRows: async (): Promise<Row[]> =>
        created.map((ref) => ({ invoice_ref: ref, split: SPLIT, client_name: "Ada Ltd", description: "Logo", created_at: "2026-11-27T10:00:00Z", chain: o.chainSays ?? null, txHash: null })),
    };
  });
  vi.doMock("@/lib/auth/wallet-binding", () => ({ browserStore: {}, mayRestoreWallet: async () => true }));
  const auth = { getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }), getSession: async () => ({ data: { session: {} } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({
    HTTPS_RPC_REQUIRED: "https required",
    getKit: async () => ({ rpc: { getLatestLedger: async () => ({ sequence: 1000 }) }, connectWallet: async () => ({ contractId: WALLET }) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage: memoryStorage().localStorage });
  const mod = await import("../src/app/invoices/page");
  return { tree: mod.default(), setters, removed, created };
}

describe("Codex invoices R8: Create pressed twice in the same task", () => {
  it("opens one invoice, not two", async () => {
    const r = await render([ready([]), "10", "Ada Ltd", "Logo"], { outcome: { kind: "done", hash: "c".repeat(64) } });
    const press = submit(r.tree);
    await Promise.all([press(), press()]);
    await settle();
    expect(r.created.length).toBe(1);
  });

  it("control: a second press after the first finished opens a second invoice", async () => {
    const r = await render([ready([]), "10", "Ada Ltd", "Logo"], { outcome: { kind: "done", hash: "c".repeat(64) } });
    const press = submit(r.tree);
    await press();
    await settle();
    await press();
    await settle();
    expect(r.created.length).toBe(2);
  });
});
