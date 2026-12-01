// Adversary x2 (f8b3539): a due day picked on the calendar is saved as it is even after it has stopped being allowed.
//
// Promise (brief spec 1): the calendar offers "a day ... from tomorrow up to a year ahead"; win condition "one outside the
// allowed range reaching the record".
// The sheet keeps the picked day in a module variable (new-invoice.tsx `due`) and chosenDueOn() returns it unchanged. pickable()
// (the only range check) runs when the day is picked, never again. The sheet stays open, and the Due row is not redrawn when the
// Lagos day turns over, so a person who picks "tomorrow" late in the evening and presses Create after midnight (or leaves
// the sheet and the page open for a day) has a due date saved that is today, or already past.
// Real: the page's own create code and the real Due row, harness of adversary-v1-due-changed-while-opening.test.ts (React state
// faked by call position, network faked). Only Date is faked, so lagosToday() sees the later day.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);

type El = { type?: unknown; props?: { children?: unknown; type?: string; onChange?: (e: { target: { value: string } }) => unknown; onSubmit?: (e: { preventDefault(): void }) => unknown } };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
const settle = () => new Promise((r) => setTimeout(r, 10));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const m of ["react", "@/lib/supabase/client", "@/lib/stellar/kit", "@/lib/invoices/chain", "@/lib/invoices/details", "@/lib/invoices/rows", "@/lib/auth/wallet-binding"]) vi.doUnmock(m);
  vi.resetModules();
});

describe("adversary x2: the due day saved is still inside the allowed range when Create is pressed", () => {
  it("a day picked as tomorrow is not saved once the Lagos day has turned over", async () => {
    // 21:00 UTC on 1 Dec is 22:00 in Lagos (UTC+1): the picked "tomorrow" is 2 Dec. Create is pressed two days later.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T21:00:00Z"));
    const states = [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [] }, "10", "Ada Ltd", "Logo"];
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      let i = 0;
      return { ...actual, default: actual, useState: (init: unknown) => [i < states.length ? states[i++] : (i++, init), () => {}], useEffect: () => {} };
    });
    const saved: (string | null | undefined)[] = [];
    vi.doMock("@/lib/invoices/chain", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
      return { ...actual, readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }), createInvoice: async () => ({ kind: "done", hash: "c".repeat(64) }) };
    });
    vi.doMock("@/lib/invoices/details", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/invoices/details")>("../src/lib/invoices/details");
      return { ...actual, listDetails: async () => [], saveDetails: async (_db: unknown, row: { due_on?: string | null }) => void saved.push(row.due_on), deleteDetails: async () => {} };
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
    vi.stubGlobal("window", { location: { replace: vi.fn(), origin: "https://caracal.test" }, localStorage: memoryStorage().localStorage });

    const mod = await import("../src/app/invoices/page");
    const nv = await import("../src/app/invoices/new-invoice");
    const tree = mod.default();
    let submit: (() => unknown) | null = null;
    walk(tree, (el) => {
      if (!submit && typeof el.props?.onSubmit === "function") submit = () => el.props!.onSubmit!({ preventDefault() {} });
    });
    if (!submit) throw new Error("no form in the page");

    // The person picks 2 Dec on the calendar (the real Due row's date input).
    let pick: ((e: { target: { value: string } }) => unknown) | null = null;
    walk((nv.DueRow as unknown as () => unknown)(), (el) => {
      if (el.props?.type === "date" && el.props.onChange) pick = el.props.onChange;
    });
    if (!pick) throw new Error("no calendar input in the Due row");
    (pick as (e: { target: { value: string } }) => unknown)({ target: { value: "2026-12-02" } });
    expect(nv.chosenDueOn()).toBe("2026-12-02");

    // The sheet stays open; two days later (Lagos 3 Dec) the person presses Create pay link.
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    await (submit as () => unknown)();
    await settle();

    // Either nothing is saved, or the day saved is still a day the calendar would have offered: 4 Dec at the earliest.
    for (const due of saved) expect(due! >= "2026-12-04").toBe(true);
  });
});
