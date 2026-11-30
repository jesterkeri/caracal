// Adversary i40. Goal 5 (a crash, an unhandled rejection or a stuck page from odd values in this browser's storage) and
// goal 3/4 (a hold with no way forward).
//
// Promise (apps/web/src/app/invoices/page.tsx savedOpenings: "The saved openings map, or an empty one for a missing,
// damaged or non-object value (which is then overwritten)"; mayStillOpen: a stamp in the future "is recorded again as
// now, so the wait is the full 3 minutes from here"; the page header: Create is never left held for ever).
//
// Attack: every value a person, an extension or an earlier build could leave under caracal.invoiceOpeningUnknown (the
// one storage record i39 did not cover). Pressing Create must neither throw nor leave the page busy: it either opens
// the invoice, or refuses with a notice, and a stamp that is old enough, or damaged, never holds Create. A stamp from
// the future holds Create for at most the 3 minutes the page promises (here: it is re-stamped, so a second press
// within the test still holds, and that is the documented behaviour).
//
// Result on 6dd0e2a: no violation found (the attacks failed); kept as a regression check.
//
// Changed for Codex invoices R10 #1 (disclosed in docs/decisions.md and the commit): a record, or an entry, that cannot
// be read is no longer read as none, since that let Create overwrite a pending opening's reservation. The DAMAGED values
// and the non-numeric stamps (ODD) now refuse Create with a notice, and become a hold from the press that ends: once it
// is over 3 minutes old, Create opens the invoice. The old numeric stamps (OLD) still hold nothing, as before.
// Real: the invoices page and src/lib/invoices/*, the shared Web Locks stand-in. Faked: React state, the network calls,
// the chain write, localStorage (a Map). Harness from codex-invoices-r9.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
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

/** One browser holding `raw` under the openings key (or nothing), with the chain writes its tab sent. */
function browser(raw: string | null, blocked = false) {
  const kept = new Map<string, string>();
  if (raw !== null) kept.set(UNKNOWN_KEY, raw);
  const created: string[] = [];
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  const win: Record<string, unknown> = { location: { replace: vi.fn(), origin: "https://caracal.test" }, addEventListener() {}, removeEventListener() {} };
  // Site data blocked: reading window.localStorage itself throws a SecurityError, as in a browser that refuses cookies.
  Object.defineProperty(win, "localStorage", {
    get: () => {
      if (blocked) throw new Error("SecurityError: The operation is insecure.");
      return localStorage;
    },
  });
  vi.stubGlobal("window", win);
  return { kept, created };
}

async function tab(b: ReturnType<typeof browser>) {
  vi.resetModules();
  const notices: unknown[] = [];
  const busy: unknown[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    const states: unknown[] = [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [] }, "10", "Ada Ltd", "Logo"];
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [
          at < states.length ? states[at] : init,
          (v: unknown) => {
            if (at === 4) busy.push(v);
            if (at === 5) notices.push(v);
          },
        ];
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
  return { press: submit(mod.default()), notices, busy };
}

const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
};
const said = (notices: unknown[]) => notices.filter((n) => typeof n === "string").join(" | ");

/** Values that are not an openings record: Create holds for 3 minutes, then opens the invoice. */
const DAMAGED = ["null", "5", '"x"', "true", "[]", "[1,2]", "{bad", "", "{", '{"a":', "0", "[[]]"];
/** Valid maps whose stamp for some other invoice is old: it holds nothing. */
const OLD = [
  JSON.stringify({ [OTHER_REF]: 1 }),
  JSON.stringify({ [OTHER_REF]: 0 }),
  JSON.stringify({ [OTHER_REF]: -5 }),
  `{"${OTHER_REF}": -1e999}`,
  `{"__proto__": 1, "constructor": 2, "${OTHER_REF}": 3}`,
];
/** Valid maps whose stamp for some other invoice is not a number: Create holds for 3 minutes, then opens the invoice. */
const ODD = [
  JSON.stringify({ [OTHER_REF]: null }),
  JSON.stringify({ [OTHER_REF]: "now" }),
  JSON.stringify({ [OTHER_REF]: { at: 1 } }),
  JSON.stringify({ [OTHER_REF]: [Date.now()] }),
];

/** Moves every stamp in the openings record `ms` into the past, as if that much time had gone by. */
function age(b: ReturnType<typeof browser>, ms: number) {
  const v = JSON.parse(b.kept.get(UNKNOWN_KEY) ?? "{}") as Record<string, number>;
  b.kept.set(UNKNOWN_KEY, JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, t]) => [k, t - ms]))));
}

/** Create is refused for a record it cannot read, and opens the invoice once the hold that record became is over. */
async function heldThenOpens(raw: string) {
  const b = browser(raw);
  const a = await tab(b);
  await a.press();
  await until("the refusal", () => said(a.notices) !== "");
  expect(b.created, said(a.notices)).toEqual([]);
  expect(said(a.notices)).toContain("could not read this browser's record");
  expect(a.busy.filter((v) => typeof v === "string")).toEqual([]);
  age(b, 4 * 60_000);
  const later = await tab(b);
  await later.press();
  await until("the answer", () => said(later.notices) !== "");
  expect(b.created.length, said(later.notices)).toBe(1);
  expect(said(later.notices)).toContain("Invoice opened");
}

describe("a damaged or odd openings record", () => {
  it.each(DAMAGED)("is not read as none: Create sends nothing and says why, then opens once the hold is over: %j", async (raw) => {
    await heldThenOpens(raw);
  });

  it.each(ODD)("a non-numeric stamp is not read as none: Create sends nothing and says why, then opens once the hold is over: %s", async (raw) => {
    await heldThenOpens(raw);
  });

  it.each(OLD)("an old stamp holds nothing: %s", async (raw) => {
    const b = browser(raw);
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices) !== "");
    expect(b.created.length, said(a.notices)).toBe(1);
    expect(said(a.notices)).toContain("Invoice opened");
  });

  it("control: a stamp from a minute ago for another invoice holds Create, with a notice and nothing busy", async () => {
    const b = browser(JSON.stringify({ [OTHER_REF]: Date.now() - 60_000 }));
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices) !== "");
    expect(b.created).toEqual([]);
    expect(said(a.notices)).toContain("may still go through");
    expect(a.busy.filter((v) => typeof v === "string")).toEqual([]);
  });

  it.each([Date.now() + 3_600_000, 1e308, 9e15])("a stamp from the future (%s) holds Create, re-stamped as now, not for ever", async (at) => {
    const b = browser(JSON.stringify({ [OTHER_REF]: at }));
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices) !== "");
    expect(b.created).toEqual([]);
    await until("the re-stamp", () => {
      const v = (JSON.parse(b.kept.get(UNKNOWN_KEY) ?? "{}") as Record<string, number>)[OTHER_REF];
      return typeof v === "number" && Math.abs(Date.now() - v) < 60_000;
    });
  });

  it("storage that throws on every access sends nothing, says why, and leaves the page not busy", async () => {
    const b = browser(null, true);
    const a = await tab(b);
    await a.press();
    await until("the refusal", () => said(a.notices) !== "");
    expect(b.created).toEqual([]);
    expect(said(a.notices)).toContain("Allow this site to store data");
    expect(a.busy.filter((v) => typeof v === "string")).toEqual([]);
  });

  it("control: no record at all opens the invoice", async () => {
    const b = browser(null);
    const a = await tab(b);
    await a.press();
    await until("the answer", () => said(a.notices) !== "");
    expect(b.created.length).toBe(1);
  });
});
