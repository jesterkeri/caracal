// Codex invoices R10 (REVISE, two P1, both in the R9 change):
// (1) An openings record that could not be read was taken as no record: savedOpenings() answered {} when a read threw, so
//     Create could write its own reservation over a pending one, read its stamp back, and open a second invoice.
//     A record that cannot be read now refuses Create and is left as it is (a damaged one becomes a hold from now).
// (2) changeOpenings wrote the shared record anyway after about a second without the lock, so a delayed heartbeat or
//     removal could write an older copy over a reservation another tab made under the lock. It now writes only under
//     the lock, and otherwise leaves the record as it is.
// Real: the invoices page, src/lib/invoices/*, the repo's shared test Web Locks. Faked: React state, network, the chain
// write, localStorage (a Map). Harness from codex-invoices-r9.test.ts.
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

/** One browser: its storage, the chain writes its tabs sent, and `failReads` reads of the openings record that throw first. */
function browser(o: { failReads?: number } = {}) {
  const kept = new Map<string, string>();
  const created: string[] = [];
  let failing = o.failReads ?? 0;
  const localStorage = {
    getItem: (k: string) => {
      if (k === UNKNOWN_KEY && failing > 0) {
        failing--;
        throw new Error("SecurityError: storage is not available just now");
      }
      return kept.get(k) ?? null;
    },
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage, addEventListener() {}, removeEventListener() {} });
  return { kept, created, onCreate: null as null | (() => void) };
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
      createInvoice: async (_kit: unknown, _split: string, ref: string) => {
        b.created.push(ref);
        b.onCreate?.();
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

const OTHER_REF = "00112233445566778899aabbccddeeff";
const record = (b: ReturnType<typeof browser>) => JSON.parse(b.kept.get(UNKNOWN_KEY) ?? "{}") as Record<string, number>;

describe("Codex invoices R10 (1): an openings record that cannot be read is not 'no record'", () => {
  it.each([2, 3])("another invoice's opening is pending and the first %i reads of the record throw: nothing is sent and its reservation stays", async (n) => {
    const b = browser({ failReads: n });
    const pending = Date.now() - 30_000;
    b.kept.set(UNKNOWN_KEY, JSON.stringify({ [OTHER_REF]: pending }));
    const a = await tab(b);
    await a.press();
    await until("the refusal", () => said(a.notices) !== "");
    expect(b.created, said(a.notices)).toEqual([]);
    expect(record(b)[OTHER_REF]).toBe(pending);
  });

  it("control: with every read answering, the pending opening holds Create", async () => {
    const b = browser();
    b.kept.set(UNKNOWN_KEY, JSON.stringify({ [OTHER_REF]: Date.now() - 30_000 }));
    const a = await tab(b);
    await a.press();
    await until("the refusal", () => said(a.notices) !== "");
    expect(b.created).toEqual([]);
    expect(said(a.notices)).toContain("may still go through");
  });
});

describe("Codex invoices R10 (2): the openings record is never changed without its lock", () => {
  /** Tab A opens an invoice while another tab holds the record's lock for `holdMs` from the moment A's send starts. */
  async function openWhileLockHeld(holdMs: number) {
    const b = browser();
    const locks = (globalThis.navigator as unknown as { locks: { request(n: string, o: { ifAvailable: true }, cb: (l: unknown) => Promise<unknown>): Promise<unknown> } }).locks;
    let during: string | undefined;
    let after: string | undefined;
    let held: Promise<unknown> = Promise.resolve();
    b.onCreate = () => {
      if (holdMs <= 0) return;
      held = locks.request(UNKNOWN_KEY, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error("the test could not take the lock");
        // Another tab, under the lock, reserves its own opening.
        b.kept.set(UNKNOWN_KEY, JSON.stringify({ ...record(b), [OTHER_REF]: Date.now() }));
        during = b.kept.get(UNKNOWN_KEY);
        await new Promise((r) => setTimeout(r, holdMs));
        after = b.kept.get(UNKNOWN_KEY);
      });
    };
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices).includes("Invoice opened"));
    await held;
    return { b, during, after, mine: b.created[0]! };
  }

  it("held past the retry window: A's removal of its record writes nothing while the lock is held elsewhere", async () => {
    const { b, during, after } = await openWhileLockHeld(1_600);
    expect(after).toBe(during);
    expect(Object.hasOwn(record(b), OTHER_REF)).toBe(true);
  }, 10_000);

  it("control: with the lock free, A's record is removed once its invoice is opened", async () => {
    const { b, mine } = await openWhileLockHeld(0);
    await until("the removal", () => !Object.hasOwn(record(b), mine));
  });
});
