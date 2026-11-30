// Adversary i38. Goal 3 (a page tells a person something it does not know, or holds an action for an outcome it
// already has): the Create hold of adversary i32 and i33 over an opening this tab saw CONFIRMED.
//
// Promise (docs/decisions.md adversary i32: Create "refuses, with nothing sent or saved, while any opening this
// browser recorded may still land"; adversary i33: it also holds "while any listed entry is not on chain and the
// network has not yet read past its opens_by_ledger", which "covers a reload, a browser whose storage refused the
// record and other devices", that is an opening whose answer was lost; standing rule: a page never claims an outcome it
// does not know; page.tsx OPENING_PENDING: "An earlier invoice's opening has no answer yet and may still go through").
//
// Defect: after an opening that DID get its answer (done, "Invoice opened"), the list read right after can come from a
// node a ledger behind (the documented lag). The row is then drawn "Opened. The network has not shown it yet", which is
// right, but openingMayStillLand (page.tsx) counts that same row as "not on chain and not yet read past opens_by_ledger"
// and the next Open invoice press is refused with "An earlier invoice's opening has no answer yet and may still go
// through, so nothing was opened". The opening has an answer: this tab confirmed it, and says so on the row above.
//
// Real: the invoices page and src/lib/invoices/*. Faked: network, kit, supabase client, the chain write, the list read
// and a small stateful React (a state change draws again one task later; the DOM is the last draw).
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

afterEach(async () => {
  await wait(30);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding", "@/lib/supabase/client"]) vi.doUnmock(m);
  vi.resetModules();
});

/** `lagging`: the list read after an opening comes from a node that does not show the new invoice yet. */
async function mount(lagging: boolean) {
  vi.resetModules();
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test", reload: vi.fn() },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: memoryStorage().localStorage,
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
  const created: string[] = [];
  const saved: string[] = [];
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      // Every opening is answered: it landed.
      createInvoice: async (_kit: unknown, _split: string, ref: string) => (created.push(ref), { kind: "done", hash: "b".repeat(64) }),
    };
  });
  vi.doMock("@/lib/invoices/details", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/details")),
    listDetails: async () => [],
    saveDetails: async (_db: unknown, row: { invoice_ref: string }) => void saved.push(row.invoice_ref),
    deleteDetails: async () => {},
  }));
  // The list read after an opening: the network shows the invoice open, or (a node a ledger behind) shows nothing yet.
  // Read at ledger 1001, before the opening's last ledger (1060), so a missing invoice may not be called unopened.
  vi.doMock("@/lib/invoices/rows", async () => ({
    ...(await vi.importActual<object>("../src/lib/invoices/rows")),
    loadRows: async () =>
      saved.map((ref) => ({
        invoice_ref: ref,
        split: SPLIT,
        client_name: "Ada Ltd",
        description: "Logo",
        created_at: new Date().toISOString(),
        opens_by_ledger: 1060,
        chain: lagging ? null : { amount: BigInt(1_500_000_000), status: "open" },
        txHash: null,
        readAt: 1001,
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
  return { view, created };
}

const type = (view: { dom: unknown }, pick: (el: El) => boolean, value: string) => find(view.dom, pick)!.props!.onChange!({ target: { value } });
async function fill(view: { dom: unknown }, amount: string) {
  type(view, (el) => el.props?.maxLength === 120, "Ada Ltd");
  type(view, (el) => el.props?.inputMode === "decimal", amount);
  await until("the typed amount", () => find(view.dom, (el) => el.props?.inputMode === "decimal" && el.props.value === amount) !== null);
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

/** Opens one invoice (answered: done), waits until the list read after it is drawn, then fills in a second one. */
async function openOneThenFillAnother(lagging: boolean) {
  const { view, created } = await mount(lagging);
  await fill(view, "150");
  expect(pressOpen(view)).toBe(true);
  await until("the opened notice", () => /Invoice opened/.test(noticeOf(view)));
  // The list read after the opening is drawn: the new invoice's row, and the page's own guard on pressing again is over.
  await until("the row of the new invoice", () => /Ada Ltd/.test(texts(find(view.dom, (e) => e.type === "section")))) ;
  await wait(50);
  await fill(view, "200");
  return { view, created };
}

describe("adversary i38: Open invoice after an opening this tab saw confirmed", () => {
  it("control: when the list read shows the first invoice open, a second opening is sent", async () => {
    const { view, created } = await openOneThenFillAnother(false);
    expect(pressOpen(view)).toBe(true);
    await until("a second send or a refusal", () => created.length >= 2 || /Reload this page in a few minutes/.test(noticeOf(view)));
    expect(created.length, "createInvoice calls").toBe(2);
  });

  it("when the list read lags, the row says the opening was confirmed, and a second press does not claim it has no answer", async () => {
    const { view, created } = await openOneThenFillAnother(true);
    // The page itself knows the first opening landed: its row says so.
    expect(texts(find(view.dom, (e) => e.type === "section"))).toMatch(/Opened\. The network has not shown it yet/);
    expect(pressOpen(view)).toBe(true);
    await until("a second send or a refusal", () => created.length >= 2 || /Reload this page in a few minutes/.test(noticeOf(view)));
    // Either the second opening goes out, or, if the page holds it, it must not say the first has no answer.
    expect(noticeOf(view), "the notice after the second press (createInvoice calls: " + created.length + ")").not.toMatch(/no answer yet/);
  });
});
