// Codex invoices R11 (REVISE, two P1 and one P2):
// (1) reserveOpening read the openings record once under the lock, then openingMayStillLand read it again and took a
//     failed read as no saved opening, so a pending opening could be written over and a second invoice opened. The one
//     read under the lock now decides, and is what the new reservation is written over.
// (2) Openings were held by the device clock only: a tab still preparing its opening (waiting for the wallet kit) lost
//     its reservation to another tab when the clock jumped forward more than 3 minutes, and both then opened. The
//     heartbeat now renews only a reservation still in the record; just before sending, under the lock, the tab checks
//     its reservation is still there and records the opening's last ledger; and every other tab holds Create, by that
//     ledger and not the clock, until the network is past it.
// (3) beginAttempt read a pay or cancel record, then read it again through attemptIn, which takes a failed read as no
//     record, and wrote a new attempt over a pending one. The first read now decides.
// Real: the invoices page, src/lib/invoices/*, the repo's shared test Web Locks. Faked: React state, network, the chain
// write, the wallet kit's load, localStorage (a Map), the clock (Date.now, shifted). Harness from codex-invoices-r10.
import { afterEach, describe, expect, it, vi } from "vitest";
import { beginAttempt, type Slot } from "../src/lib/invoices/attempt";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const UNKNOWN_KEY = "caracal.invoiceOpeningUnknown";
const OTHER_REF = "00112233445566778899aabbccddeeff";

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

/** One browser: its storage (`failReads`: the 1-based reads of the openings record that throw), and the chain writes sent. */
function browser(o: { failReads?: number[] } = {}) {
  const kept = new Map<string, string>();
  const created: string[] = [];
  let reads = 0;
  const localStorage = {
    getItem: (k: string) => {
      if (k === UNKNOWN_KEY && o.failReads?.includes(++reads)) throw new Error("SecurityError: storage is not available just now");
      return kept.get(k) ?? null;
    },
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage, addEventListener() {}, removeEventListener() {} });
  return { kept, created, reads: () => reads };
}

/** One tab. `kitWaits`: the wallet kit's load waits for it. `result`: what its chain write answers. */
async function tab(b: ReturnType<typeof browser>, o: { kitWaits?: Promise<void>; result?: "done" | "unknown" } = {}) {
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
        return o.result === "unknown" ? { kind: "unknown", message: "The answer was lost." } : { kind: "done", hash: "c".repeat(64) };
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
    getKit: async () => {
      await o.kitWaits;
      return { rpc: { getLatestLedger: async () => ({ sequence: 1000 }) }, connectWallet: async () => ({ contractId: WALLET }) };
    },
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
const record = (b: ReturnType<typeof browser>) => JSON.parse(b.kept.get(UNKNOWN_KEY) ?? "{}") as Record<string, number>;

/** The device clock, shifted forward by `ms` from now on. */
function clockJumps(ms: number) {
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + ms);
}

/** Every single read, and every pair of reads, among the first seven of the openings record. */
const FAILURES: number[][] = [];
for (let i = 1; i <= 7; i++) {
  FAILURES.push([i]);
  for (let j = i + 1; j <= 7; j++) FAILURES.push([i, j]);
}

describe("Codex invoices R11 (1): reads of the openings record that fail, at each read", () => {
  it.each(FAILURES.map((f) => [f.join("+"), f] as const))("another opening is pending and read(s) %s of the record throw: nothing is sent", async (_name, k) => {
    const b = browser({ failReads: k });
    const pending = Date.now() - 30_000;
    b.kept.set(UNKNOWN_KEY, JSON.stringify({ [OTHER_REF]: pending }));
    const a = await tab(b);
    await a.press();
    await until("the refusal", () => said(a.notices) !== "");
    expect(b.created, `read ${k} failed; said: ${said(a.notices)}`).toEqual([]);
    expect(record(b)[OTHER_REF]).toBe(pending);
  });

  it("control: with no opening pending, the same browser opens the invoice", async () => {
    const b = browser();
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices).includes("Invoice opened"));
    expect(b.created).toHaveLength(1);
  });
});

describe("Codex invoices R11 (2): the device clock jumping forward does not let two tabs open", () => {
  it("tab A is still loading the wallet kit when the clock jumps 4 minutes and tab B opens: A then sends nothing", async () => {
    const b = browser();
    let release!: () => void;
    const kitWaits = new Promise<void>((r) => (release = r));
    const a = await tab(b, { kitWaits });
    const pressA = a.press();
    await until("A's reservation", () => Object.keys(record(b)).length === 1);
    clockJumps(4 * 60_000);
    const t = await tab(b);
    await t.press();
    await until("B's answer", () => said(t.notices) !== "");
    expect(b.created, said(t.notices)).toHaveLength(1); // B opened, A's reservation having expired by the clock
    release();
    await pressA;
    await until("A's answer", () => said(a.notices) !== "");
    expect(b.created, said(a.notices)).toHaveLength(1);
    expect(said(a.notices)).toContain("nothing was opened");
  });

  it("tab A's answer was lost, the clock jumps 4 minutes, and tab B presses: B sends nothing while A's opening may still land by its ledger", async () => {
    const b = browser();
    const a = await tab(b, { result: "unknown" });
    await a.press();
    await until("A's answer", () => said(a.notices) !== "");
    expect(b.created).toHaveLength(1);
    clockJumps(4 * 60_000);
    const t = await tab(b);
    await t.press();
    await until("B's answer", () => said(t.notices) !== "");
    expect(b.created, said(t.notices)).toHaveLength(1);
    expect(said(t.notices)).toContain("may still go through");
  });

  it("control: A's opening was confirmed, the clock jumps, and B opens its own", async () => {
    const b = browser();
    const a = await tab(b);
    await a.press();
    await until("A's answer", () => said(a.notices).includes("Invoice opened"));
    clockJumps(4 * 60_000);
    const t = await tab(b);
    await t.press();
    await until("B's answer", () => said(t.notices).includes("Invoice opened"));
    expect(b.created).toHaveLength(2);
  });
});

describe("Codex invoices R11 (3): beginAttempt decides from its one read", () => {
  const locks = () => (globalThis.navigator as unknown as { locks: Parameters<typeof beginAttempt>[2] }).locks;

  /** A slot holding a pending attempt, whose reads after the first `ok` throw. */
  function slot(ok: number) {
    let stored: { by: unknown; id: unknown } = { by: 5000, id: "pending-1" };
    let n = 0;
    const s: Slot = {
      lock: "test.attempt.r11",
      get: () => {
        if (++n > ok) throw new Error("SecurityError: storage is not available just now");
        return stored;
      },
      set: (a) => void (stored = { by: a.by, id: a.id }),
      remove: () => void (stored = { by: null, id: null }),
    };
    return { s, stored: () => stored };
  }

  it("the first read finds the pending attempt and the second read throws: it is not written over", async () => {
    const { s, stored } = slot(1);
    const begun = await beginAttempt(s, 6000, locks());
    expect(begun.ok).toBe(false);
    expect(stored()).toEqual({ by: 5000, id: "pending-1" });
  });

  it("control: with every read answering, the pending attempt holds", async () => {
    const { s, stored } = slot(Number.POSITIVE_INFINITY);
    const begun = await beginAttempt(s, 6000, locks());
    expect(begun).toEqual({ ok: false, held: { id: "pending-1", by: 5000 } });
    expect(stored()).toEqual({ by: 5000, id: "pending-1" });
  });
});
