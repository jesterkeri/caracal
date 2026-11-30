// The Create hold for an entry the network could not be asked about (adversary i35's fix). Such an entry holds Create
// while its opening could still land: started in the last few minutes, or, at the press, the network not yet past its
// opens_by_ledger. An old one whose last ledger has passed (an archived entry reads as unreadable too) must not hold
// Create for ever.
// Harness: adversary-i35-create-unreadable-entry.test.ts's (real invoices page; faked network, kit, supabase, the
// chain write and the list read). Here one entry is already saved and the page is loaded once.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);

type El = { type?: unknown; props?: { children?: unknown; className?: string; onClick?: () => unknown; onChange?: (e: unknown) => unknown; onSubmit?: (e: { preventDefault(): void }) => unknown; maxLength?: number; disabled?: boolean; inputMode?: string; type?: string; value?: string } };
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
function find(node: unknown, pick: (el: El) => boolean): El | null {
  let found: El | null = null;
  walk(node, (el) => {
    if (!found && pick(el)) found = el;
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
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding", "@/lib/supabase/client"]) vi.doUnmock(m);
  vi.resetModules();
});

/** What outlives a reload: the browser's storage, the database rows, and the chain writes sent so far. */
type World = { kept: Map<string, string>; refuse: (key: string) => boolean; saved: string[]; created: string[]; outcomes: unknown[]; reads: "missing" | "unreadable"; createdAt: string; opensBy: number; tip: number };

/** One load of the page (a fresh module graph, as after a reload) over `world`. */
async function mount(world: World) {
  vi.resetModules();
  const base = memoryStorage(world.kept).localStorage;
  const localStorage = {
    ...base,
    setItem: (k: string, v: string) => {
      if (world.refuse(k)) throw new Error("QuotaExceededError");
      base.setItem(k, v);
    },
  };
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test", reload: vi.fn() },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage,
  });
  const slots: unknown[] = [];
  let hook = 0;
  let mounted = false;
  let mod: { default: () => unknown } | undefined = undefined;
  const view = { dom: null as unknown };
  const draw = () => {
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
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      createInvoice: async (_kit: unknown, _split: string, ref: string) => (world.created.push(ref), world.outcomes[world.created.length - 1] ?? world.outcomes[world.outcomes.length - 1]),
    };
  });
  vi.doMock("@/lib/invoices/details", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/details")),
    listDetails: async () => [],
    saveDetails: async (_db: unknown, row: { invoice_ref: string }) => void world.saved.push(row.invoice_ref),
    deleteDetails: async () => {},
  }));
  // The saved entry as the list reads it: "unreadable", the network could not be asked about this one invoice just now.
  vi.doMock("@/lib/invoices/rows", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/rows")),
    loadRows: async () =>
      world.saved.map((ref) => ({
        invoice_ref: ref,
        split: SPLIT,
        client_name: "Ada Ltd",
        description: "Logo",
        created_at: world.createdAt,
        opens_by_ledger: world.opensBy,
        ...(world.reads === "missing" ? { chain: null, txHash: null, readAt: 1000 } : { chain: "unreadable", txHash: null }),
      })),
  }));
  vi.doMock("@/lib/auth/wallet-binding", () => ({ browserStore: {}, mayRestoreWallet: async () => true }));
  const auth = { getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }), getSession: async () => ({ data: { session: {} } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({
    HTTPS_RPC_REQUIRED: "https required",
    getKit: async () => ({ rpc: { getLatestLedger: async () => ({ sequence: world.tip }) }, connectWallet: async () => ({ contractId: WALLET }) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  mod = await import("../src/app/invoices/page");
  draw();
  await until("the form", () => find(view.dom, (el) => typeof el.props?.onSubmit === "function") !== null);
  return view;
}

const type = (view: { dom: unknown }, pick: (el: El) => boolean, value: string) => find(view.dom, pick)!.props!.onChange!({ target: { value } });
async function fill(view: { dom: unknown }) {
  type(view, (el) => el.props?.maxLength === 120, "Ada Ltd");
  type(view, (el) => el.props?.inputMode === "decimal", "150");
  await until("the typed amount", () => find(view.dom, (el) => el.props?.inputMode === "decimal" && el.props.value === "150") !== null);
}
/** Presses "Open invoice" as a person can: only when the button is enabled. Returns whether it could be pressed. */
function pressOpen(view: { dom: unknown }): boolean {
  const button = find(view.dom, (el) => el.type === "button" && el.props?.type === "submit");
  if (!button || button.props?.disabled === true) return false;
  void find(view.dom, (el) => typeof el.props?.onSubmit === "function")!.props!.onSubmit!({ preventDefault() {} });
  return true;
}
const noticeOf = (view: { dom: unknown }) => {
  const el = find(view.dom, (e) => typeof e.props?.className === "string" && e.props.className.startsWith("msg msg-"));
  return el ? texts(el) : "";
};


const HOUR_AGO = () => new Date(Date.now() - 60 * 60_000).toISOString();
const world = (o: { createdAt: string; opensBy: number; tip: number }): World => ({ kept: new Map(), refuse: () => false, saved: ["a".repeat(32)], created: [], outcomes: [{ kind: "done", hash: "c".repeat(64) }], reads: "unreadable", ...o });

async function pressOnce(w: World) {
  const view = await mount(w);
  await fill(view);
  const pressed = pressOpen(view);
  if (pressed) await until("a send or a notice", () => w.created.length > 0 || noticeOf(view) !== "");
  return { pressed, notice: noticeOf(view) };
}

describe("Create and an entry the network could not be asked about", () => {
  it("started an hour ago, but the network is not yet past its last ledger: nothing is sent", async () => {
    const w = world({ createdAt: HOUR_AGO(), opensBy: 1060, tip: 1000 });
    const r = await pressOnce(w);
    expect(w.created).toEqual([]);
    expect(r.notice).toContain("may still go through");
  });

  it("at its last ledger exactly: nothing is sent", async () => {
    const w = world({ createdAt: HOUR_AGO(), opensBy: 1000, tip: 1000 });
    await pressOnce(w);
    expect(w.created).toEqual([]);
  });

  it("control: an old entry whose last ledger has passed does not hold Create: the new invoice is sent", async () => {
    const w = world({ createdAt: HOUR_AGO(), opensBy: 900, tip: 1000 });
    const r = await pressOnce(w);
    expect(r.pressed).toBe(true);
    expect(w.created).toHaveLength(1);
  });

  it("no usable last ledger, started just now: nothing is sent", async () => {
    const w = world({ createdAt: new Date().toISOString(), opensBy: 0, tip: 1000 });
    await pressOnce(w);
    expect(w.created).toEqual([]);
  });

  it("control: no usable last ledger, started an hour ago: the new invoice is sent", async () => {
    const w = world({ createdAt: HOUR_AGO(), opensBy: 0, tip: 1000 });
    await pressOnce(w);
    expect(w.created).toHaveLength(1);
  });
});
