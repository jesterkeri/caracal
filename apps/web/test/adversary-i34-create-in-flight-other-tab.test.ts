// Adversary i34. Goal 3 (a page offers or sends an action, here Create, while an earlier action of the same kind may
// still land, including across tabs).
//
// Promise (decisions adversary i32 and i33: "Create now refuses, with nothing sent or saved, while any opening this
// browser recorded may still land ... which also covers one still on its way in another tab"; Codex invoices R8 #3:
// "each press made a fresh ref, so the contract's duplicate check could not stop two invoices"): when one tab has
// pressed Open invoice and its opening is on its way, a second tab of the same browser does not send another
// create_invoice with a fresh ref.
//
// Defect: the record that holds Create across tabs (caracal.invoiceOpeningUnknown, rememberUnknownOpening) is written
// only after create() has read the sign-in account, read the network's newest ledger and saved the details to the
// database (each up to 20 s, bounded). The R8 guard (`creating`) is a module variable, so it is per tab. In that
// stretch nothing in storage says an opening is being prepared, and the other tab's list (read before the details
// were saved) shows no entry, so a press in a second tab passes openingMayStillLand and sends its own create_invoice.
// When the first tab's save then answers, it sends too: two openings, two payable invoices, for one press each.
//
// Real: the invoices page and src/lib/invoices/*, a stateful React (a state change draws again one task later; the
// DOM is the last draw). Two tabs are two fresh module graphs over one localStorage and one set of database rows.
// Faked: network, kit, supabase client, the chain write and the database save.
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

/**
 * What the two tabs share: the browser's storage, the database rows and the chain writes sent so far. `gate` holds the
 * first tab's step at `holdAt` (the database save, or the chain write) until `open()` is called.
 */
type World = { kept: Map<string, string>; saved: string[]; created: string[]; holdAt: "save" | "create"; saveCalls: number; createCalls: number; gate: Promise<void>; open: () => void };
function newWorld(holdAt: World["holdAt"]): World {
  let open = () => {};
  const gate = new Promise<void>((r) => (open = r));
  return { kept: new Map(), saved: [], created: [], holdAt, saveCalls: 0, createCalls: 0, gate, open };
}

/** One tab: a fresh module graph over `world`. */
async function mount(world: World) {
  vi.resetModules();
  const localStorage = memoryStorage(world.kept).localStorage;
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
      createInvoice: async (_kit: unknown, _split: string, ref: string) => {
        const first = world.createCalls++ === 0;
        world.created.push(ref);
        if (first && world.holdAt === "create") await world.gate;
        return { kind: "done", hash: "b".repeat(64) };
      },
    };
  });
  vi.doMock("@/lib/invoices/details", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/details")),
    listDetails: async () => [],
    // The database answers the first save late (a slow network); the entry exists once the save is answered.
    saveDetails: async (_db: unknown, row: { invoice_ref: string }) => {
      const first = world.saveCalls++ === 0;
      if (first && world.holdAt === "save") await world.gate;
      world.saved.push(row.invoice_ref);
    },
    deleteDetails: async () => {},
  }));
  // A tab lists what the database holds when it reads (nothing is on chain for a saved entry that was not opened yet).
  vi.doMock("@/lib/invoices/rows", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/rows")),
    loadRows: async () => world.saved.map((ref) => ({ invoice_ref: ref, split: SPLIT, client_name: "Ada Ltd", description: "Logo", created_at: new Date().toISOString(), opens_by_ledger: 1060, chain: null, txHash: null, readAt: 1000 })),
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
const busy = (view: { dom: unknown }) => /Approve it with your passkey/.test(texts(view.dom));

/**
 * Tab A presses Open invoice and its step at `holdAt` is slow. While it waits, tab B (opened before, so its list shows
 * nothing) presses Open invoice for the same job. Then the slow step answers. Returns the create_invoice refs sent.
 */
async function twoTabs(holdAt: World["holdAt"]): Promise<string[]> {
  const world = newWorld(holdAt);
  const a = await mount(world);
  const b = await mount(world);
  await fill(a);
  await fill(b);
  expect(pressOpen(a)).toBe(true);
  await until("tab A busy", () => busy(a));
  // Tab A is waiting on its slow step. Tab B's press, as a person can make it.
  const pressedB = pressOpen(b);
  if (pressedB) await until("tab B sent or refused", () => world.created.length >= 1 || noticeOf(b) !== "");
  world.open();
  await until("tab A finished or refused", () => world.created.length >= 2 || (!busy(a) && noticeOf(a) !== ""));
  // Give a second send time to show itself.
  await wait(50);
  return world.created;
}

describe("adversary i34: Create in a second tab while the first tab's opening is on its way", () => {
  it("control: once the opening is being sent (its record kept), the second tab's press sends nothing more", async () => {
    const created = await twoTabs("create");
    expect(created.length, "create_invoice calls: " + created.join(", ")).toBe(1);
  });

  it("while the first tab is still saving the client's name, the second tab's press sends nothing more", async () => {
    const created = await twoTabs("save");
    expect(created.length, "create_invoice calls (two tabs, one press each, one job): " + created.join(", ")).toBeLessThanOrEqual(1);
  });
});
