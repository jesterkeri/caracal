// Adversary i26. Goals 1 and 3: a model check of every row the invoices page can draw.
//
// For each combination of what the network read (missing, open, paid, cancelled, unreadable, at several ledgers),
// what this browser kept (a cancellation record, a confirmation, an opening whose answer was lost, details saved a
// moment ago or long ago), the real invoices page (apps/web/src/app/invoices/page.tsx, shown() and heldNow()) draws
// one row. The rules it is held to (decisions: Codex invoices R3 #2, adversary i11, i12, i16, i17, i19, i23, Codex
// invoices R1 #2, R4, R6):
//   - "Copy pay link" and "Cancel invoice" are offered only for an invoice read open, with no cancellation of it
//     that may still land, and not one this browser saw cancelled;
//   - "Remove this entry" is offered only for an invoice the network read as missing after the last ledger its
//     opening could land at, that this browser did not see opened, with no lost opening answer and no details saved
//     in the last 15 minutes;
//   - "Paid" is said only of an invoice read paid.
//
// Every test here PASSES: pass i26 found no defect in these rules. Kept as a regression check. Real: the invoices page
// and src/lib/invoices/*. Faked: network, kit, supabase client, the list read, and a small stateful React.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import type { Row } from "../src/lib/invoices/rows";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const CANCEL_KEY = "caracal.invoiceCancelPending";
const CANCEL_IDS = `${CANCEL_KEY}.ids`;
const CONFIRMED_KEY = "caracal.invoiceConfirmed";
const OPENING_KEY = "caracal.invoiceOpeningUnknown";
const OPENS_BY = 800;
const CANCEL_BY = 1060;
const usdc = (n: number) => BigInt(Math.round(n * 1e7));

type El = { key?: string | null; props?: { children?: unknown; onClick?: () => unknown } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ");
}
function articles(node: unknown): El[] {
  const found: El[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n !== "object" || n === null) return;
    if ((n as { type?: unknown }).type === "article") found.push(n as El);
    walk((n as El).props?.children);
  };
  walk(node);
  return found;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let stopDrawing = () => {};
afterEach(() => {
  stopDrawing();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding", "@/lib/supabase/client"]) vi.doUnmock(m);
  vi.resetModules();
});

async function drawRows(rows: Row[], store: Map<string, string>) {
  vi.stubGlobal("navigator", { locks: (globalThis.navigator as { locks?: unknown }).locks, clipboard: { writeText: async () => {} } });
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), origin: "https://caracal.test", reload: vi.fn() },
    addEventListener: () => {},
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
  }));
  vi.doMock("@/lib/invoices/details", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/details")), listDetails: async () => [] }));
  vi.doMock("@/lib/invoices/rows", async () => ({ ...(await vi.importActual<object>("../src/lib/invoices/rows")), loadRows: async () => rows }));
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
  await wait(300);
  // Under a loaded full run the first rows can take longer than 300 ms (once 0 of 675 were drawn by then, on 0e9fd44
  // plus the Codex R8 fixes): wait for them, then settle as long as before. Every assertion is unchanged.
  if (articles(view.dom).length === 0) {
    for (const end = Date.now() + 10_000; articles(view.dom).length === 0 && Date.now() < end; ) await wait(50);
    await wait(300);
  }
  return view;
}

type Chain = "missing" | "open" | "paid" | "cancelled" | "unreadable";
type Case = {
  ref: string;
  chain: Chain;
  readAt: number | undefined;
  record: "none" | "id" | "legacy";
  confirmed: "none" | "opened" | "cancelled";
  hold: "none" | "lost-answer" | "recent";
};

function allCases(): Case[] {
  const out: Case[] = [];
  let n = 0;
  for (const chain of ["missing", "open", "paid", "cancelled", "unreadable"] as Chain[])
    for (const readAt of [undefined, 700, 900, CANCEL_BY, CANCEL_BY + 1])
      for (const record of ["none", "id", "legacy"] as const)
        for (const confirmed of ["none", "opened", "cancelled"] as const)
          for (const hold of ["none", "lost-answer", "recent"] as const) {
            n += 1;
            out.push({ ref: n.toString(16).padStart(4, "0").repeat(8), chain, readAt, record, confirmed, hold });
          }
  return out;
}

function rowOf(c: Case, now: number): Row {
  const chain = c.chain === "missing" ? null : c.chain === "unreadable" ? "unreadable" : { amount: usdc(150), status: c.chain };
  return {
    invoice_ref: c.ref,
    split: SPLIT,
    client_name: "Ada Ltd",
    description: "Logo",
    created_at: new Date(c.hold === "recent" ? now - 60_000 : now - 3 * 3600_000).toISOString(),
    opens_by_ledger: OPENS_BY,
    chain,
    txHash: null,
    ...(c.readAt === undefined ? {} : { readAt: c.readAt }),
  } as Row;
}

describe("adversary i26: every row the invoices page draws keeps its action rules", () => {
  it("control: one open row with nothing recorded offers its pay link, Copy and Cancel", async () => {
    const c: Case = { ref: "ab".repeat(16), chain: "open", readAt: 900, record: "none", confirmed: "none", hold: "none" };
    const view = await drawRows([rowOf(c, Date.now())], new Map());
    const text = texts(articles(view.dom)[0]);
    expect(text).toContain("Copy pay link");
    expect(text).toContain("Cancel invoice");
    expect(text).toContain("Open, waiting for payment");
  });

  it("no combination offers Copy or Cancel, Remove, or says Paid against what is known", async () => {
    const now = Date.now();
    const cases = allCases();
    const store = new Map<string, string>();
    const cancelBy: Record<string, number> = {};
    const ids: Record<string, string> = {};
    const confirmed: Record<string, string> = {};
    const opening: Record<string, number> = {};
    for (const c of cases) {
      if (c.record !== "none") cancelBy[c.ref] = CANCEL_BY;
      if (c.record === "id") ids[c.ref] = `attempt-${c.ref}`;
      if (c.confirmed !== "none") confirmed[c.ref] = c.confirmed;
      if (c.hold === "lost-answer") opening[c.ref] = now - 30_000;
    }
    store.set(CANCEL_KEY, JSON.stringify(cancelBy));
    store.set(CANCEL_IDS, JSON.stringify(ids));
    store.set(CONFIRMED_KEY, JSON.stringify(confirmed));
    store.set(OPENING_KEY, JSON.stringify(opening));
    const view = await drawRows(
      cases.map((c) => rowOf(c, now)),
      store,
    );
    const drawn = articles(view.dom);
    expect(drawn.length).toBe(cases.length);
    const wrong: string[] = [];
    for (const [i, c] of cases.entries()) {
      const text = texts(drawn[i]);
      const label = JSON.stringify(c);
      const held = c.record !== "none" && !(c.chain === "paid" || c.chain === "cancelled" || (c.chain === "open" && c.readAt !== undefined && c.readAt > CANCEL_BY));
      const offersAction = text.includes("Copy pay link") || text.includes("Cancel invoice");
      if (offersAction && (c.chain !== "open" || held || c.confirmed === "cancelled")) wrong.push(`action offered: ${label}`);
      const offersRemove = text.includes("Remove this entry");
      const proven = c.chain === "missing" && c.readAt !== undefined && c.readAt > OPENS_BY;
      if (offersRemove && (!proven || c.confirmed === "opened" || c.hold !== "none")) wrong.push(`remove offered: ${label}`);
      if (/\bPaid\b/.test(text) && c.chain !== "paid") wrong.push(`paid said: ${label}`);
      // An open invoice read with nothing kept against it is the only row that may say "Open, waiting for payment".
      if (text.includes("Open, waiting for payment") && (c.chain !== "open" || held || c.confirmed === "cancelled")) wrong.push(`open said: ${label}`);
    }
    expect(wrong).toEqual([]);
    // Not vacuous: the combinations include rows that offer every action, and rows that do not.
    const texted = drawn.map((a) => texts(a));
    expect(texted.filter((t) => t.includes("Cancel invoice")).length).toBeGreaterThan(20);
    expect(texted.filter((t) => t.includes("Remove this entry")).length).toBeGreaterThan(5);
    expect(texted.filter((t) => t.includes("Cancelling: Caracal could not confirm")).length).toBeGreaterThan(5);
    expect(texted.filter((t) => t.includes("Cancelled. The network has not shown it yet")).length).toBeGreaterThan(5);
  }, 60_000);

  it("odd values in every record this page keeps never stop it drawing, and none counts as a record", async () => {
    const ref = "cd".repeat(16);
    const odd = ["null", "[]", "{}", '"x"', "1e999", "-1", "0", "[1,2]", '{"__proto__":1}', "{", "", "x".repeat(70_000), `{"${ref}":null}`, `{"${ref}":{"a":1}}`, `{"${ref}":"1060"}`, `{"${ref}":1060.5}`, `{"${ref}":-5}`, `{"${ref}":99999999999}`];
    const row = rowOf({ ref, chain: "open", readAt: 900, record: "none", confirmed: "none", hold: "none" }, Date.now());
    for (const v of odd) {
      const store = new Map<string, string>([
        [CANCEL_KEY, v],
        [CANCEL_IDS, v],
        [CONFIRMED_KEY, v],
        [OPENING_KEY, v],
      ]);
      const view = await drawRows([row], store);
      const text = texts(articles(view.dom)[0]);
      expect(text, `stored value ${v.slice(0, 40)}`).toContain("Cancel invoice");
      stopDrawing();
      vi.resetModules();
    }
  }, 60_000);
});
