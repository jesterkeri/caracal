// Codex invoices R9 (REVISE, one P1): two tabs could open two invoices at once. Create checked for an opening that may
// still land, then wrote its own record, with nothing making the two one step across tabs: a second tab pressing
// between them saw no record, passed the check, and both sent a create_invoice with fresh refs.
// The check and the record are now made under one Web Lock (page.tsx reserveOpening), the record is read back, and
// nothing is sent from a browser without Web Locks or whose storage does not keep it.
//
// Two tabs are two module graphs of the real invoices page over one localStorage and the repo's shared test Web Locks
// (test/setup-web-locks.ts). Tab B presses Create from inside tab A's read of the openings record, so B runs exactly
// while A is at its check (A's read has returned what was there before B), rather than after A wrote its record.
// Faked: React state, the network calls, the chain write. Harness from codex-invoices-r8-create.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const UNKNOWN_KEY = "caracal.invoiceOpeningUnknown";

type El = { props?: { children?: unknown; onSubmit?: (e: { preventDefault(): void }) => unknown } };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
function submit(node: unknown): () => Promise<unknown> {
  let found: (() => Promise<unknown>) | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onSubmit === "function") found = async () => el.props!.onSubmit!({ preventDefault() {} });
  });
  if (!found) throw new Error("no form");
  return found;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/supabase/client", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding"]) vi.doUnmock(m);
  vi.resetModules();
});

/** One browser: its localStorage (shared by its tabs), the chain writes its tabs sent, and a hook on reads of the openings record. */
function browser(o: { refuse?: boolean } = {}) {
  const kept = new Map<string, string>();
  const created: string[] = [];
  let onRead: { left: number; run: () => void } | null = null;
  const localStorage = {
    getItem: (k: string) => {
      const v = kept.get(k) ?? null;
      if (k === UNKNOWN_KEY && onRead && --onRead.left === 0) {
        const run = onRead.run;
        onRead = null;
        run();
      }
      return v;
    },
    setItem: (k: string, v: string) => {
      if (o.refuse && k === UNKNOWN_KEY) throw new Error("QuotaExceededError");
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage, addEventListener() {}, removeEventListener() {} });
  return {
    kept,
    created,
    /** Runs `run` from inside the `nth` read of the openings record from now on, after that read has taken its value. */
    atRead: (nth: number, run: () => void) => void (onRead = { left: nth, run }),
  };
}

/** One tab: a fresh module graph of the invoices page with a filled form. Its notices are collected. */
async function tab(b: ReturnType<typeof browser>) {
  vi.resetModules();
  const notices: unknown[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    const states: unknown[] = [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [] }, "10", "Ada Ltd", "Logo"];
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [at < states.length ? states[at] : init, (v: unknown) => (at === 5 ? notices.push(v) : undefined)];
      },
      useEffect: () => {},
    };
  });
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    return {
      ...actual,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      createInvoice: async (_kit: unknown, _split: string, ref: string) => (b.created.push(ref), { kind: "done", hash: "c".repeat(64) }),
    };
  });
  vi.doMock("@/lib/invoices/details", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/details")>("../src/lib/invoices/details");
    return { ...actual, listDetails: async () => [], saveDetails: async () => {}, deleteDetails: async () => {} };
  });
  vi.doMock("@/lib/invoices/rows", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/rows")>("../src/lib/invoices/rows");
    return { ...actual, loadRows: async () => [] };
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
  const mod = await import("../src/app/invoices/page");
  return { press: submit(mod.default()), notices };
}

/** Both tabs' presses have finished: each has said something, and every send has answered. */
const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
};

const said = (notices: unknown[]) => notices.filter((n) => typeof n === "string").join(" | ");

describe("Codex invoices R9: two tabs pressing Create at the same moment open one invoice", () => {
  it.each([1, 2])("tab B presses during tab A's read number %i of the openings record: one create_invoice, not two", async (nth) => {
    const b = browser();
    const a = await tab(b);
    const other = await tab(b);
    let second: Promise<unknown> | null = null;
    b.atRead(nth, () => void (second = other.press()));
    const first = a.press();
    await first;
    await second;
    await until("both tabs to answer", () => said(a.notices) !== "" && said(other.notices) !== "");
    expect(b.created.length, `sent: ${b.created.join(", ")}; A said: ${said(a.notices)}; B said: ${said(other.notices)}`).toBe(1);
  });

  it("a browser without Web Locks sends nothing, and says why", async () => {
    const b = browser();
    const a = await tab(b);
    vi.stubGlobal("navigator", {});
    await a.press();
    await until("the refusal", () => said(a.notices) !== "");
    expect(b.created).toEqual([]);
    expect(said(a.notices)).toContain("nothing was opened");
  });

  it("storage that will not keep the record sends nothing, and says why", async () => {
    const b = browser({ refuse: true });
    const a = await tab(b);
    await a.press();
    await until("the refusal", () => said(a.notices) !== "");
    expect(b.created).toEqual([]);
    expect(said(a.notices)).toContain("Allow this site to store data");
  });

  it("control: one tab alone opens its invoice", async () => {
    const b = browser();
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices) !== "");
    expect(b.created.length).toBe(1);
    expect(said(a.notices)).toContain("Invoice opened");
  });

  it("control: a second tab pressing after the first tab's invoice is opened opens its own", async () => {
    const b = browser();
    const a = await tab(b);
    const other = await tab(b);
    await a.press();
    await until("A's answer", () => said(a.notices).includes("Invoice opened"));
    await other.press();
    await until("B's answer", () => said(other.notices).includes("Invoice opened"));
    expect(b.created.length).toBe(2);
  });
});
