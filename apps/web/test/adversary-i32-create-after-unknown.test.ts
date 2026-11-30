// Adversary i32. Goal 3 (a page offers or sends an action, here Create, while an earlier action of the same kind may
// still land).
//
// Promise (decisions Codex invoices R8 #3: "each made a fresh ref, so the contract's duplicate check could not stop two
// invoices"; apps/web/src/app/invoices/page.tsx outcomeText: "the answer was lost, so it may have gone through. Do not
// repeat it yet. Reload this page and check the list first."; goal 3: never offer or send Create while an earlier
// Create may still land): once an opening's answer is lost, the page says not to repeat it, so it must not open a
// second invoice for the same form while the first may still land.
//
// Defect: after an "unknown" outcome the form keeps its values (only a "done" clears them) and "Open invoice" stays
// enabled. A second press makes a fresh ref, saves new details and sends a second create_invoice, so if the first
// lands too the owner has two open invoices for one job, each payable.
//
// Real: the invoices page and src/lib/invoices/*. Faked: network, kit, supabase client, the two chain writes and a small
// stateful React (a state change draws again one task later; the DOM is the last draw).
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);

type El = { type?: unknown; props?: { children?: unknown; onClick?: () => unknown; onChange?: (e: unknown) => unknown; onSubmit?: (e: { preventDefault(): void }) => unknown; maxLength?: number; disabled?: boolean; inputMode?: string; type?: string } };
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

/** `outcomes`: what each createInvoice call answers, in order. */
async function mount(outcomes: unknown[]) {
  const { localStorage } = memoryStorage();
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
  const created: string[] = [];
  const saved: string[] = [];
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
      createInvoice: async (_kit: unknown, _split: string, ref: string) => (created.push(ref), outcomes[created.length - 1] ?? outcomes[outcomes.length - 1]),
    };
  });
  vi.doMock("@/lib/invoices/details", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/details")),
    listDetails: async () => [],
    saveDetails: async (_db: unknown, row: { invoice_ref: string }) => void saved.push(row.invoice_ref),
    deleteDetails: async () => {},
  }));
  // Nothing is on chain for any saved entry yet, as when an opening's answer was lost.
  vi.doMock("@/lib/invoices/rows", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/rows")),
    loadRows: async () => saved.map((ref) => ({ invoice_ref: ref, split: SPLIT, client_name: "Ada Ltd", description: "Logo", created_at: new Date().toISOString(), opens_by_ledger: 1060, chain: null, txHash: null, readAt: 1000 })),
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
  return { view, created, saved };
}

const type = (view: { dom: unknown }, pick: (el: El) => boolean, value: string) => find(view.dom, pick)!.props!.onChange!({ target: { value } });
async function fill(view: { dom: unknown }) {
  type(view, (el) => el.props?.maxLength === 120, "Ada Ltd");
  type(view, (el) => el.props?.inputMode === "decimal", "150");
  await until("the typed amount", () => find(view.dom, (el) => el.props?.inputMode === "decimal" && (el.props as { value?: string }).value === "150") !== null);
}
/** Presses "Open invoice" as a person can: only when the button is enabled. Returns whether it could be pressed. */
function pressOpen(view: { dom: unknown }): boolean {
  const button = find(view.dom, (el) => el.type === "button" && el.props?.type === "submit");
  if (!button || button.props?.disabled === true) return false;
  void find(view.dom, (el) => typeof el.props?.onSubmit === "function")!.props!.onSubmit!({ preventDefault() {} });
  return true;
}

describe("adversary i32: Create after an opening whose answer was lost", () => {
  it("control: after an opening that was proven not sent, a second press opens a second invoice", async () => {
    const { view, created } = await mount([{ kind: "not-sent", message: "The passkey prompt was closed." }, { kind: "done", hash: "a".repeat(64) }]);
    await fill(view);
    expect(pressOpen(view)).toBe(true);
    await until("the not-sent notice", () => /did not go through/.test(texts(view.dom)));
    expect(pressOpen(view)).toBe(true);
    await until("the second send", () => created.length === 2);
    expect(created.length).toBe(2);
  });

  it("after an opening whose answer was lost, the page does not send a second opening for the same form", async () => {
    const { view, created } = await mount([{ kind: "unknown", message: "The relay did not answer." }, { kind: "done", hash: "b".repeat(64) }]);
    await fill(view);
    expect(pressOpen(view)).toBe(true);
    await until("the lost-answer notice", () => /the answer was lost, so it may have gone through/.test(texts(view.dom)));
    // The page has just said "Do not repeat it yet". A person who presses Open invoice anyway (the form still holds
    // the same client and amount) must not send a second create_invoice while the first may still land.
    pressOpen(view);
    await wait(300);
    expect(created.length, "createInvoice calls while the first opening may still land: " + created.join(", ")).toBe(1);
  });
});
