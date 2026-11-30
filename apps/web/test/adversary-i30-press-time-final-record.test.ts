// Adversary i30. Goal 3 (a page offers sharing the pay link of an invoice that this browser has already seen paid or
// cancelled, across tabs, where a real browser draws only after a state change).
//
// Promise (docs/decisions.md adversary i29: "an invoice that record calls paid is drawn as Paid (no pay link, no
// Cancel) and one it calls cancelled as cancelled, whatever a later read says"; adversary i23 and Codex invoices R7:
// the invoices page reads the records again at the press of Copy pay link and Cancel invoice, because a real browser
// draws only after a state change; standing rule: a page never claims an outcome it does not know).
//
// Defect: i29 made shown() and heldNow() honour the shared final record (`pay:<split>:<ref>`, "paid" or "cancelled"),
// but copy() and cancel() still re-read only the cancellation record and the invoices page's own "cancelled"
// confirmation at the press (src/app/invoices/page.tsx copy(), cancel()). The pay page (another tab) reads the invoice
// paid or cancelled and stores the record; the storage event reaches this tab, a draw is queued, and the button drawn
// before it is still pressable: it puts the pay link of a paid or cancelled invoice on the clipboard to be sent to a
// client, and Cancel starts a cancellation of a paid or cancelled invoice (a record, a passkey prompt).
//
// Real: the invoices page and src/lib/invoices/*. Faked: network, kit, supabase client, the list read, the clipboard,
// cancelInvoice (counted, never sent) and a small stateful React (a state change draws again one task later; the DOM
// is the last draw). A `storage` event is delivered to every listener the page registered, as a browser does to the
// other tabs; the button pressed is the one drawn before it (a press in the gap before the redraw).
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

type El = { props?: { children?: unknown; onClick?: () => unknown } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ");
}
function find(node: unknown, pick: (el: El) => boolean): El | null {
  let found: El | null = null;
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n !== "object" || n === null) return;
    if (!found && pick(n as El)) found = n as El;
    walk((n as El).props?.children);
  };
  walk(node);
  return found;
}
const button = (dom: unknown, label: string) => find(dom, (el) => typeof el.props?.onClick === "function" && texts(el.props.children).includes(label));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Draws still queued when a test ends must not run against the next test's (or no) window. */
let stopDrawing = () => {};

afterEach(() => {
  stopDrawing();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding", "@/lib/supabase/client"]) vi.doUnmock(m);
  vi.resetModules();
});

const openRow = (): Row =>
  ({ invoice_ref: REF, split: SPLIT, client_name: "Ada Ltd", description: "Logo", created_at: new Date(Date.now() - 3 * 3600_000).toISOString(), opens_by_ledger: 800, chain: { amount: usdc(150), status: "open" }, txHash: null, readAt: 1000 }) as Row;

async function mount() {
  const store = new Map<string, string>();
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const copied: string[] = [];
  const cancelSent = vi.fn();
  vi.stubGlobal("navigator", { locks: (globalThis.navigator as { locks?: unknown }).locks, clipboard: { writeText: async (t: string) => void copied.push(t) } });
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test", reload: vi.fn() },
    addEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, [...(listeners.get(type) ?? []), fn]),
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
    cancelInvoice: async (...args: unknown[]) => {
      cancelSent(...args);
      return { kind: "not-sent", message: "stub: never sent" };
    },
  }));
  vi.doMock("@/lib/invoices/details", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/details")), listDetails: async () => [] }));
  vi.doMock("@/lib/invoices/rows", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/rows")), loadRows: async () => [openRow()] }));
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
  await wait(150);
  /** What the pay page of another tab does when it reads the invoice final: the record is stored, this tab gets a storage event. */
  const otherTabSeesFinal = (status: "paid" | "cancelled") => {
    store.set(CONFIRMED_KEY, JSON.stringify({ [payKey(SPLIT, REF)]: status }));
    for (const fn of listeners.get("storage") ?? []) fn({ key: CONFIRMED_KEY });
  };
  return { view, copied, cancelSent, otherTabSeesFinal };
}

describe("adversary i30: another tab saw the invoice paid or cancelled; the open row of this tab is pressed before it is redrawn", () => {
  it("control: with no final record, Copy pay link copies the link", async () => {
    const { view, copied } = await mount();
    const btn = button(view.dom, "Copy pay link");
    expect(btn).not.toBeNull();
    await btn!.props!.onClick!();
    expect(copied).toEqual([`https://caracal.test/pay/${SPLIT}/${REF}`]);
  });

  it("control: once redrawn after the record, the row offers neither Copy pay link nor Cancel invoice", async () => {
    const { view, otherTabSeesFinal } = await mount();
    otherTabSeesFinal("paid");
    await wait(50);
    expect(button(view.dom, "Copy pay link")).toBeNull();
    expect(button(view.dom, "Cancel invoice")).toBeNull();
  });

  for (const status of ["paid", "cancelled"] as const) {
    it(`the pay link is not put on the clipboard for an invoice this browser saw ${status}`, async () => {
      const { view, copied, otherTabSeesFinal } = await mount();
      const stale = button(view.dom, "Copy pay link");
      expect(stale).not.toBeNull();
      otherTabSeesFinal(status);
      await stale!.props!.onClick!();
      expect(copied, `the link of an invoice this browser saw ${status} was copied`).toEqual([]);
    });

    it(`Cancel invoice sends nothing for an invoice this browser saw ${status}`, async () => {
      const { view, cancelSent, otherTabSeesFinal } = await mount();
      const stale = button(view.dom, "Cancel invoice");
      expect(stale).not.toBeNull();
      otherTabSeesFinal(status);
      await stale!.props!.onClick!();
      // The handler is `void cancel(...)`: let it run on (it reads the ledger, records, then would send).
      await wait(150);
      expect(cancelSent, `a cancellation of an invoice this browser saw ${status} was started`).not.toHaveBeenCalled();
    });
  }
});
