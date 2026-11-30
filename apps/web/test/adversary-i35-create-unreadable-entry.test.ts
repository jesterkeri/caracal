// Adversary i35. Goal 3 (a page offers or sends an action, here Create, while an earlier action of the same kind may
// still land: across reloads, and with storage that refuses some writes).
//
// Promise (decisions adversary i33: "Create now also holds while any listed entry is not on chain and the network
// has not yet read past its opens_by_ledger ... which covers a reload, a browser whose storage refused the record
// and other devices"; adversary i32: after a lost opening answer "Do not repeat it yet"; Codex invoices R8 #3: a
// second press must not make a second invoice for one job).
//
// Defect: that hold (page.tsx openingMayStillLand) looks only at listed entries whose chain is null. An entry the
// network could not be asked about just now (rows.ts loadRows: chain "unreadable", one invoice's simulation failed
// or timed out while the ledger read works) is neither on chain nor proven unable to open, yet it does not hold
// Create: after a reload in a browser that kept no record of the lost opening, Open invoice is enabled and sends a
// second opening with a fresh ref while the first may still land. The row itself says only "Status unknown".
//
// Real: the invoices page and src/lib/invoices/*. Faked: network, kit, supabase client, the chain write, the list
// read, and a small stateful React (a state change draws again one task later; the DOM is the last draw). A reload
// is a fresh module graph over the same storage and the same database rows.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const UNKNOWN_KEY = "caracal.invoiceOpeningUnknown";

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
type World = { kept: Map<string, string>; refuse: (key: string) => boolean; saved: string[]; created: string[]; outcomes: unknown[]; reads: "missing" | "unreadable" };
const newWorld = (outcomes: unknown[], reads: World["reads"], refuse: (key: string) => boolean = () => false): World => ({ kept: new Map(), refuse, saved: [], created: [], outcomes, reads });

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
  // No answer about any saved entry's chain state, as when an opening's answer was lost. The details were saved just now.
  // "missing": the network answered that the contract has no such invoice (at ledger 1000, before its last ledger 1060).
  // "unreadable": the network could not be asked about this one invoice just now (rows.ts loadRows, readInvoiceAt threw).
  vi.doMock("@/lib/invoices/rows", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/rows")),
    loadRows: async () =>
      world.saved.map((ref) => ({
        invoice_ref: ref,
        split: SPLIT,
        client_name: "Ada Ltd",
        description: "Logo",
        created_at: new Date().toISOString(),
        opens_by_ledger: 1060,
        ...(world.reads === "missing" ? { chain: null, txHash: null, readAt: 1000 } : { chain: "unreadable", txHash: null }),
      })),
  }));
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
/** Waits until the page has finished a press and drawn its notice (and no busy line is left). */
const settled = (view: { dom: unknown }) => until("a notice after the press", () => noticeOf(view) !== "" && !/Approve it with your passkey/.test(texts(view.dom)));

/**
 * Session 1 presses Open invoice once and gets a lost answer. The page is then reloaded (session 2), the form is
 * filled with the same job, and Open invoice is pressed again if it can be. Returns the createInvoice refs sent.
 */
async function lostThenReloadThenPress(world: World): Promise<string[]> {
  const first = await mount(world);
  await fill(first);
  expect(pressOpen(first)).toBe(true);
  await settled(first);
  // This browser kept no record of the lost opening. Since Codex invoices R9 an opening whose record storage refuses is
  // not sent at all, so the record is now lost at the reload instead (as a browser clearing site data would); before,
  // storage refused every write of it. The entry in the list is still all that can hold Create.
  world.kept.delete(UNKNOWN_KEY);
  // A reload: the module graph (this tab's own memory) is gone; storage and the database stay.
  const second = await mount(world);
  await fill(second);
  const pressed = pressOpen(second);
  if (pressed) await until("a second send or a refusal", () => world.created.length >= 2 || noticeOf(second) !== "");
  return world.created;
}

const LOST = [{ kind: "unknown", message: "The relay did not answer." }, { kind: "done", hash: "b".repeat(64) }];

describe("adversary i35: Create after a lost opening answer, a reload, and a list read that could not ask about the entry", () => {
  it("control: when the network answers that the entry is not on chain yet, a second opening is not sent (storage refusing the record)", async () => {
    const created = await lostThenReloadThenPress(newWorld(LOST, "missing"));
    expect(created.length, "createInvoice calls: " + created.join(", ")).toBe(1);
  });

  it("when the network could not be asked about the entry just now, a second opening is not sent either", async () => {
    const created = await lostThenReloadThenPress(newWorld(LOST, "unreadable"));
    expect(created.length, "createInvoice calls while the first opening may still land: " + created.join(", ")).toBeLessThanOrEqual(1);
  });
});
