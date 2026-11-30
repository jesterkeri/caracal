// Adversary i43: the record of the last ledgers of openings (caracal.invoiceOpeningBy, Codex invoices R11 #2) read as
// damaged holds Create in every tab for ever. page.tsx's rule for the sibling record (openingsHeld, R10 #1) is that
// a damaged record or entry becomes a hold that ends, "rather than reading as no opening or holding Create for ever",
// and that a person is told what to do. A value in caracal.invoiceOpeningBy that is not a JSON object of whole ledgers
// reads as null in readOpeningsBy, holdForSend answers "unreadable" on every press, nothing ever rewrites or drops it,
// and the page says "Reload this page in a few minutes", which never helps.
// Real: the invoices page, src/lib/invoices/*, the repo's shared test Web Locks. Faked: React state, network, the chain
// write, the wallet kit's load, localStorage (a Map), the clock (Date.now, shifted). Harness from codex-invoices-r11.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const BY_KEY = "caracal.invoiceOpeningBy";
const OTHER_REF = "00112233445566778899aabbccddeeff";
const TIP = 1000;
/** The network's latest ledger the page reads (Codex invoices R12 #1: "an hour later" moves the network on too). */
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
function browser() {
  const kept = new Map<string, string>();
  const created: string[] = [];
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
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

const DAMAGED: [string, string][] = [
  ["text that is not JSON", "{not json"],
  ["a JSON array", "[]"],
  ["a number", "5"],
  ["a ledger written as text", JSON.stringify({ [OTHER_REF]: "1060" })],
  ["a ledger that is not a whole number", JSON.stringify({ [OTHER_REF]: 1060.5 })],
  ["a ledger that is null", JSON.stringify({ [OTHER_REF]: null })],
];

describe("adversary i43: a damaged record of openings' last ledgers", () => {
  beforeEach(() => {
    networkTip = TIP;
  });

  it("control: a record whose only entry is a ledger the network is already past does not hold Create", async () => {
    const b = browser();
    b.kept.set(BY_KEY, JSON.stringify({ [OTHER_REF]: TIP - 1 }));
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices).includes("Invoice opened"));
    expect(b.created).toHaveLength(1);
  });

  it("control: a record with a ledger the network has not reached holds Create", async () => {
    const b = browser();
    b.kept.set(BY_KEY, JSON.stringify({ [OTHER_REF]: TIP + 30 }));
    const a = await tab(b);
    await a.press();
    await until("the refusal", () => said(a.notices).includes("may still go through"));
    expect(b.created).toEqual([]);
  });

  it.each(DAMAGED)("%s: an hour later, with no opening pending anywhere, Create is not held for ever", async (_name, value) => {
    const b = browser();
    b.kept.set(BY_KEY, value);
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    expect(b.created, said(first.notices)).toEqual([]);
    // An hour on the device's clock: every stamp the page keeps has long expired.
    clockJumps(60 * 60_000);
    // ...and on the network, about 720 ledgers (changed in Codex invoices R12 #1: a damaged record now holds by ledger,
    // not by the clock, so an hour that only the clock saw is no longer enough; the assertion is unchanged).
    networkTip = TIP + 720;
    const later = await tab(b);
    await later.press();
    await until("the second answer", () => said(later.notices) !== "");
    expect(b.created, `still held after an hour; said: ${said(later.notices)}`).toHaveLength(1);
  });
});
