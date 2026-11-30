// Codex invoices R12.
// #1: a damaged record of openings' last ledgers (caracal.invoiceOpeningBy) was replaced by a hold by the device clock
// (three minutes) and an empty ledgers record, so a forward clock jump released Create while an opening recorded there
// could still land, as the network had not moved. Recovery must hold by a network ledger, never by the clock, survive a
// dropped storage write, and hold whatever the (possibly stale) list shows: this harness lists no invoices at all.
// #2: no page may be framed by another site (Content-Security-Policy frame-ancestors 'none', X-Frame-Options DENY).
// Real: the invoices page, src/lib/invoices/*, the repo's shared test Web Locks, next.config.ts. Faked: React state,
// network, the chain write, the wallet kit's load, localStorage (a Map), the clock. Harness from adversary i43.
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
const HELD = "may still go through|could not read this browser's record";
const refused = (s: string) => new RegExp(HELD).test(s);

describe("Codex invoices R12 #1: a damaged ledgers record holds by ledger, not by the clock", () => {
  it("a clock jump with the network standing still does not release Create (failed before the fix)", async () => {
    const b = browser();
    b.kept.set(BY_KEY, DAMAGED);
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    expect(b.created).toEqual([]);
    clockJumps(4 * 60_000);
    const later = await tab(b);
    await later.press();
    await until("the second answer", () => said(later.notices) !== "");
    expect(b.created, `sent after a clock jump alone; said: ${said(later.notices)}`).toEqual([]);
    expect(refused(said(later.notices)), said(later.notices)).toBe(true);
  });

  it("an hour on the clock with the network standing still: still held", async () => {
    const b = browser();
    b.kept.set(BY_KEY, DAMAGED);
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    clockJumps(60 * 60_000);
    const later = await tab(b);
    await later.press();
    await until("the second answer", () => said(later.notices) !== "");
    expect(b.created).toEqual([]);
  });

  it("past one opening's window but not two (61 to 120 ledgers on): still held", async () => {
    for (const ahead of [61, 120]) {
      const b = browser();
      b.kept.set(BY_KEY, DAMAGED);
      networkTip = TIP;
      const first = await tab(b);
      await first.press();
      await until("the first refusal", () => said(first.notices) !== "");
      networkTip = TIP + ahead;
      const later = await tab(b);
      await later.press();
      await until("the second answer", () => said(later.notices) !== "");
      expect(b.created, `sent ${ahead} ledgers on; said: ${said(later.notices)}`).toEqual([]);
    }
  });

  it("control: once the network is past the hold, Create opens the invoice", async () => {
    const b = browser();
    b.kept.set(BY_KEY, DAMAGED);
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    networkTip = TIP + 121;
    const later = await tab(b);
    await later.press();
    await until("the second answer", () => said(later.notices).includes("Invoice opened"));
    expect(b.created).toHaveLength(1);
  });

  it("a write the browser silently drops leaves the damaged record holding: nothing is sent, even an hour later", async () => {
    const b = browser({ dropLedgerWrites: true });
    b.kept.set(BY_KEY, DAMAGED);
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    clockJumps(60 * 60_000);
    const later = await tab(b);
    await later.press();
    await until("the second answer", () => said(later.notices) !== "");
    expect(b.created).toEqual([]);
    expect(b.kept.get(BY_KEY)).toBe(DAMAGED);
  });

  it("the device-clock openings record is left alone by the recovery", async () => {
    const b = browser();
    b.kept.set(BY_KEY, DAMAGED);
    const first = await tab(b);
    await first.press();
    await until("the first refusal", () => said(first.notices) !== "");
    const openings = b.kept.get("caracal.invoiceOpeningUnknown");
    expect(openings === undefined || !openings.includes("(unreadable record)"), String(openings)).toBe(true);
  });
});

describe("Codex invoices R12 #2: no page can be framed by another site", () => {
  it("every path, the pay page and the home page included, sends frame-ancestors 'none' and X-Frame-Options DENY", async () => {
    const { default: config } = await import("../next.config");
    const rules = (await config.headers?.()) ?? [];
    const all = rules.filter((r) => r.source === "/:path*");
    expect(all).toHaveLength(1);
    const h = Object.fromEntries(all[0].headers.map((x) => [x.key.toLowerCase(), x.value]));
    expect(h["content-security-policy"]).toBe("frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
  });
});
