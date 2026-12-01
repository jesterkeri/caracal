// Adversary zc1 (d2e27ec). Goal 1 (a person is handed the pay link of an invoice that is no longer payable).
//
// Promise (brief spec 4: the detail pane has "the pay link with Copy/Share"; spec 5: "Every figure and state shown matches the
// chain and the stored records"; the page's own rule, adversary i23/i30 in page.tsx copy(): "Read again at the press: ... this
// browser may have seen the invoice paid or cancelled (the shared final record)", because a real browser draws only after a
// state change and the button drawn before it is still pressable).
//
// Defect: Copy pay link re-reads the final record and the pending-cancellation record at the press (copy()), but the Share
// button next to it does not: where navigator.share exists (every phone, the main way a link is sent) it calls
// navigator.share({ url }) straight from the drawn row (page.tsx, the "Share" button's onClick). The pay link of an invoice
// this browser has already seen paid or cancelled is put in the share sheet to be sent to a client.
//
// Real: the invoices page and src/lib/invoices/*, harness of adversary-i30-press-time-final-record.test.ts with
// navigator.share added. Faked: network, kit, supabase client, the list read, the clipboard, share (counted).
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
  const shared: string[] = [];
  const cancelSent = vi.fn();
  vi.stubGlobal("navigator", { locks: (globalThis.navigator as { locks?: unknown }).locks, clipboard: { writeText: async (t: string) => void copied.push(t) }, share: async (d: { url?: string }) => void shared.push(d.url ?? "") });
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
  return { view, copied, shared, cancelSent, otherTabSeesFinal };
}

describe("adversary zc1: another tab saw the invoice paid or cancelled; Share is pressed before the row is redrawn", () => {
  it("control: with no final record, Share hands the pay link to the share sheet", async () => {
    const { view, shared } = await mount();
    const btn = button(view.dom, "Share");
    expect(btn).not.toBeNull();
    await btn!.props!.onClick!();
    expect(shared).toEqual([`https://caracal.test/pay/${SPLIT}/${REF}`]);
  });

  for (const status of ["paid", "cancelled"] as const) {
    it(`control: Copy pay link refuses an invoice this browser saw ${status}`, async () => {
      const { view, copied, otherTabSeesFinal } = await mount();
      const stale = button(view.dom, "Copy pay link");
      otherTabSeesFinal(status);
      await stale!.props!.onClick!();
      expect(copied).toEqual([]);
    });

    it(`Share does not hand over the pay link of an invoice this browser saw ${status}`, async () => {
      const { view, shared, otherTabSeesFinal } = await mount();
      const stale = button(view.dom, "Share");
      expect(stale).not.toBeNull();
      otherTabSeesFinal(status);
      await stale!.props!.onClick!();
      expect(shared, `the link of an invoice this browser saw ${status} was shared`).toEqual([]);
    });
  }
});
