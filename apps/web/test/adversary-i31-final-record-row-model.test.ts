// Adversary i31. Goals 1 and 3: a model check of the rows the invoices page draws once the shared final record
// (`pay:<split>:<ref>`, "paid" or "cancelled", adversary i27 to i30) is one more thing this browser kept.
//
// Promise (docs/decisions.md adversary i29: "shown() and heldNow() draw an invoice that record calls paid as Paid (no
// pay link, no Cancel) and one it calls cancelled as cancelled, whatever a later read says"; standing rule: a page
// never claims an outcome it does not know). For every combination of what the network read (open, unreadable, paid,
// cancelled, at several ledgers), a cancellation record, this browser's own cancelled confirmation, and the shared
// final record, the real invoices page draws one row, which is held to:
//   - Copy pay link, Cancel invoice and "Open, waiting for payment" only for an invoice read open with no final
//     record, no cancellation that may still land and no cancelled confirmation;
//   - "Paid" only of an invoice read paid or that record calls paid; "Cancelled" only of one read cancelled or that
//     either record calls cancelled (a held cancellation says "Cancelling", which is not "Cancelled").
// Result on 6891224: every combination holds (the attack failed); kept as a regression check. i26 did not have the
// final-record dimension. Real: the invoices page and src/lib/invoices/*. Faked: network, kit, supabase client, the
// list read, and a small stateful React.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { payKey } from "../src/lib/invoices/confirmed";
import type { Row } from "../src/lib/invoices/rows";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const CANCEL_KEY = "caracal.invoiceCancelPending";
const CANCEL_IDS = `${CANCEL_KEY}.ids`;
const CONFIRMED_KEY = "caracal.invoiceConfirmed";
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
  return view;
}

type Chain = "open" | "unreadable" | "paid" | "cancelled";
type Case = { ref: string; chain: Chain; readAt: number | undefined; record: "none" | "id"; confirmed: "none" | "cancelled"; final: "none" | "paid" | "cancelled" };

function allCases(): Case[] {
  const out: Case[] = [];
  let n = 0;
  for (const chain of ["open", "unreadable", "paid", "cancelled"] as Chain[])
    for (const readAt of [undefined, 900, CANCEL_BY, CANCEL_BY + 1])
      for (const record of ["none", "id"] as const)
        for (const confirmed of ["none", "cancelled"] as const)
          for (const final of ["none", "paid", "cancelled"] as const) {
            // A paid invoice cannot also be cancelled: skip the combinations two true records contradict.
            if ((chain === "paid" && (final === "cancelled" || confirmed === "cancelled")) || (chain === "cancelled" && final === "paid")) continue;
            if (final === "paid" && confirmed === "cancelled") continue;
            n += 1;
            out.push({ ref: n.toString(16).padStart(4, "0").repeat(8), chain, readAt, record, confirmed, final });
          }
  return out;
}

function rowOf(c: Case, now: number): Row {
  const chain = c.chain === "unreadable" ? "unreadable" : { amount: usdc(150), status: c.chain };
  return {
    invoice_ref: c.ref,
    split: SPLIT,
    client_name: "Ada Ltd",
    description: "Logo",
    created_at: new Date(now - 3 * 3600_000).toISOString(),
    opens_by_ledger: OPENS_BY,
    chain,
    txHash: null,
    ...(c.readAt === undefined ? {} : { readAt: c.readAt }),
  } as Row;
}

describe("adversary i31: the rows the invoices page draws with the shared final record", () => {
  it("control: one open row with nothing recorded offers its pay link, Copy and Cancel", async () => {
    const c: Case = { ref: "ab".repeat(16), chain: "open", readAt: 900, record: "none", confirmed: "none", final: "none" };
    const view = await drawRows([rowOf(c, Date.now())], new Map());
    const text = texts(articles(view.dom)[0]);
    expect(text).toContain("Copy pay link");
    expect(text).toContain("Cancel invoice");
    expect(text).toContain("Open, waiting for payment");
  });

  it("control: an open row the final record calls paid is drawn Paid, with no action", async () => {
    const c: Case = { ref: "ab".repeat(16), chain: "open", readAt: 900, record: "none", confirmed: "none", final: "paid" };
    const store = new Map([[CONFIRMED_KEY, JSON.stringify({ [payKey(SPLIT, c.ref)]: "paid" })]]);
    const view = await drawRows([rowOf(c, Date.now())], store);
    const text = texts(articles(view.dom)[0]);
    expect(text).toContain("Paid");
    expect(text).not.toContain("Copy pay link");
    expect(text).not.toContain("Cancel invoice");
  });

  it("no combination offers an action, or says Open, Paid or Cancelled, against what is known", async () => {
    const now = Date.now();
    const cases = allCases();
    const cancelBy: Record<string, number> = {};
    const ids: Record<string, string> = {};
    const confirmed: Record<string, string> = {};
    for (const c of cases) {
      if (c.record !== "none") {
        cancelBy[c.ref] = CANCEL_BY;
        ids[c.ref] = `attempt-${c.ref}`;
      }
      if (c.confirmed !== "none") confirmed[c.ref] = c.confirmed;
      if (c.final !== "none") confirmed[payKey(SPLIT, c.ref)] = c.final;
    }
    const store = new Map<string, string>([
      [CANCEL_KEY, JSON.stringify(cancelBy)],
      [CANCEL_IDS, JSON.stringify(ids)],
      [CONFIRMED_KEY, JSON.stringify(confirmed)],
    ]);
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
      const settledByRead = c.chain === "paid" || c.chain === "cancelled" || (c.chain === "open" && c.readAt !== undefined && c.readAt > CANCEL_BY);
      const clear = c.chain === "open" && c.final === "none" && c.confirmed !== "cancelled" && (c.record === "none" || settledByRead);
      const offersAction = text.includes("Copy pay link") || text.includes("Cancel invoice");
      if (offersAction && !clear) wrong.push(`action offered: ${label}`);
      if (text.includes("Open, waiting for payment") && !clear) wrong.push(`open said: ${label}`);
      if (/\bPaid\b/.test(text) && !(c.chain === "paid" || c.final === "paid")) wrong.push(`paid said: ${label}`);
      if (/\bCancelled\b/.test(text) && !(c.chain === "cancelled" || c.final === "cancelled" || c.confirmed === "cancelled")) wrong.push(`cancelled said: ${label}`);
      if (c.final === "paid" && c.chain === "open" && !/\bPaid\b/.test(text)) wrong.push(`paid record not honoured: ${label}`);
    }
    expect(wrong).toEqual([]);
    const texted = drawn.map((a) => texts(a));
    expect(texted.filter((t) => t.includes("Cancel invoice")).length).toBeGreaterThan(3);
    expect(texted.filter((t) => /\bPaid\b/.test(t)).length).toBeGreaterThan(10);
  }, 60_000);
});
