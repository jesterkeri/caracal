// Codex release R1 #1 (1 Dec): a damaged record of openings' last ledgers was replaced by a hold to the recovery read's
// tip + 120. An RPC reading more than 120 ledgers behind the ledger an earlier opening was signed against ended that hold
// while the opening could still land. Harness copied from codex-invoices-r12 (itself from adversary i43).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const BY_KEY = "caracal.invoiceOpeningBy";
const OTHER_REF = "00112233445566778899aabbccddeeff";
const TIP = 1000;
/** The network's latest ledger the page reads. */
let networkTip = TIP;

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

/** One browser: its storage, and the chain writes sent. */
function browser(opts: { dropLedgerWrites?: boolean } = {}) {
  const kept = new Map<string, string>();
  const created: string[] = [];
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    // dropLedgerWrites: the browser silently does not keep writes to the ledgers record.
    setItem: (k: string, v: string) => void (opts.dropLedgerWrites && k === BY_KEY ? undefined : kept.set(k, v)),
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage, addEventListener() {}, removeEventListener() {} });
  return { kept, created };
}

/** One tab of the invoices page, ready, with no invoices listed. */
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
      createInvoice: async (_kit: unknown, _split: string, ref: string) => {
        b.created.push(ref);
        await Promise.resolve();
        return { kind: "done", hash: "c".repeat(64) };
      },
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
    getKit: async () => ({ rpc: { getLatestLedger: async () => ({ sequence: networkTip }) }, connectWallet: async () => ({ contractId: WALLET }) }),
  }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const mod = await import("../src/app/invoices/page");
  return { press: submit(mod.default()), notices };
}

const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
};
const said = (notices: unknown[]) => notices.filter((n) => typeof n === "string").join(" | ");

/** The device clock, shifted forward by `ms` from now on. */
function clockJumps(ms: number) {
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + ms);
}


beforeEach(() => {
  networkTip = TIP;
});

const DAMAGED = "{not json";
const HIGH_KEY = "caracal.invoiceOpeningHigh";
const HELD = "may still go through|could not read this browser's record";
const refused = (s: string) => new RegExp(HELD).test(s);

describe("Codex release R1 #1: a damaged ledgers record is never held for less than an opening recorded here", () => {
  it("an opening sent records the highest last ledger before it is sent", async () => {
    const b = browser();
    const t = await tab(b);
    await t.press();
    await until("the opening", () => b.created.length > 0 || said(t.notices) !== "");
    expect(b.created, said(t.notices)).toHaveLength(1);
    expect(Number(b.kept.get(HIGH_KEY))).toBeGreaterThanOrEqual(TIP + 1);
  });

  it("recovery read from an RPC 200 ledgers behind does not release Create before the earlier opening's last ledger", async () => {
    const b = browser();
    // An earlier opening from this browser may land up to ledger 1060; then the ledgers record was damaged.
    b.kept.set(HIGH_KEY, "1060");
    b.kept.set(BY_KEY, DAMAGED);
    networkTip = 800; // a lagging RPC serves the recovery read
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    expect(b.created).toEqual([]);
    networkTip = 1000; // past the lagging read's own window (800 + 120), before 1060
    const later = await tab(b);
    await later.press();
    await until("the second answer", () => said(later.notices) !== "");
    expect(b.created, `sent while an earlier opening could still land; said: ${said(later.notices)}`).toEqual([]);
    expect(refused(said(later.notices)), said(later.notices)).toBe(true);
    networkTip = 1061; // the earlier opening can no longer land
    const after = await tab(b);
    await after.press();
    await until("the third answer", () => b.created.length > 0 || said(after.notices) !== "");
    expect(b.created, said(after.notices)).toHaveLength(1);
  });

  it("a damaged high mark refuses and sends nothing", async () => {
    const b = browser();
    b.kept.set(HIGH_KEY, "\"x\"");
    const t = await tab(b);
    await t.press();
    await until("the answer", () => said(t.notices) !== "");
    expect(b.created).toEqual([]);
    expect(refused(said(t.notices)), said(t.notices)).toBe(true);
  });
});
