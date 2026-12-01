// Adversary v1 (10237be): the "Pay link ready" stage can show a different due date than the one saved with the invoice.
//
// Promise (brief spec 1): "the due date saved with its details is the one shown when it was created".
// createOnce (src/app/invoices/page.tsx) saves the details with `due_on: chosenDueOn()` before the passkey prompt, then
// announces `dueOn: chosenDueOn()` again after the invoice is confirmed. chosenDueOn() reads the sheet's live Due choice,
// and the Due chips (new-invoice.tsx DueRow) are not disabled while the passkey prompt and the network are answering, so a
// tap on "30 days" in that window makes the sheet tell the person (and the client they send the link to) a due date that
// is not the one in the record.
// Harness from codex-invoices-r8-create.test.ts: React state faked, network calls faked, the page's create code is real.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);

type El = { type?: unknown; props?: { children?: unknown; onClick?: () => unknown; onSubmit?: (e: { preventDefault(): void }) => unknown; role?: string } };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
const settle = () => new Promise((r) => setTimeout(r, 10));
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join("") : typeof n === "string" || typeof n === "number" ? String(n) : typeof n === "object" && n !== null ? text((n as El).props?.children) : "");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/supabase/client", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding", "../src/app/invoices/new-invoice"]) vi.doUnmock(m);
  vi.resetModules();
});

describe("adversary v1: the due date shown when the invoice opened is the one saved", () => {
  it("a Due chip tapped while the passkey prompt is open does not change the date announced for that invoice", async () => {
    const states = [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [] }, "10", "Ada Ltd", "Logo"];
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      let i = 0;
      return { ...actual, default: actual, useState: (init: unknown) => [i < states.length ? states[i++] : (i++, init), () => {}], useEffect: () => {} };
    });
    const saved: (string | null | undefined)[] = [];
    const announced: { dueOn: string }[] = [];
    let tapThirty: () => unknown = () => {
      throw new Error("the 30 days chip was not found");
    };
    vi.doMock("@/lib/invoices/chain", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
      return {
        ...actual,
        readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
        // The passkey prompt is open: the person taps "30 days" on the still-live sheet, then approves.
        createInvoice: async () => {
          tapThirty();
          return { kind: "done", hash: "c".repeat(64) };
        },
      };
    });
    vi.doMock("@/lib/invoices/details", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/invoices/details")>("../src/lib/invoices/details");
      return { ...actual, listDetails: async () => [], saveDetails: async (_db: unknown, row: { due_on?: string | null }) => void saved.push(row.due_on), deleteDetails: async () => {} };
    });
    vi.doMock("@/lib/invoices/rows", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/invoices/rows")>("../src/lib/invoices/rows");
      return { ...actual, loadRows: async () => [] };
    });
    vi.doMock("../src/app/invoices/new-invoice", async () => {
      const actual = await vi.importActual<typeof import("../src/app/invoices/new-invoice")>("../src/app/invoices/new-invoice");
      return { ...actual, announceOpened: (o: import("../src/app/invoices/new-invoice").Opened | null) => (o && announced.push(o), actual.announceOpened(o)) };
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
    const nv = await import("../src/app/invoices/new-invoice");
    const tree = mod.default();

    // The page's own form, and the sheet's real Due row (a component element in the tree: called here to get its chips).
    let submit: (() => unknown) | null = null;
    let dueRow: El | null = null;
    walk(tree, (el) => {
      if (!submit && typeof el.props?.onSubmit === "function") submit = () => el.props!.onSubmit!({ preventDefault() {} });
      if (el.type === nv.DueRow) dueRow = el;
    });
    if (!submit || !dueRow) throw new Error("no form or no Due row in the page");
    const chips: El[] = [];
    walk((nv.DueRow as unknown as () => unknown)(), (el) => el.props?.role === "radio" && chips.push(el));
    const thirty = chips.find((c) => text(c).includes("30 days"));
    if (!thirty) throw new Error("no 30 days chip");
    tapThirty = () => thirty.props!.onClick!();

    await (submit as () => unknown)();
    await settle();

    expect(saved.length).toBe(1);
    expect(announced.length).toBe(1);
    // The record holds the 14 day date (the default, when the invoice was created); "Pay link ready" must say the same.
    expect(announced[0]!.dueOn).toBe(saved[0]);
  });
});
