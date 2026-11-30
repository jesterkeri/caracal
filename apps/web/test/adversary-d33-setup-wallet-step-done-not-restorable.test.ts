// Adversary d33 (1): the guided setup's wallet step is ticked, with a Next to step 2, for a wallet that the next page
// cannot find.
//
// The wallet page opens a connected wallet for "this visit" even when it could not record that the wallet belongs to the
// signed-in account (lib/auth/account.ts bindIfStillSignedIn answers "not-saved" when storage refuses the write or the
// sign-in cannot be confirmed; app/wallet/page.tsx connected() then still sets state "connected"). Every page after it
// finds the wallet through restoreWallet (lib/split/restore.ts), which restores a saved session only for the account it
// is bound to (mayRestoreWallet), so /split, Money, Home and /setup all say "no wallet" for it.
//
// The page's setup bar takes `done` from state.kind === "connected" (app/wallet/page.tsx, <SetupBar step={1} done=...>).
// So the bar ticks "Create your passkey wallet" and offers Next to /split?setup=1, which then says "This browser has no
// wallet open for your account", while /setup (which reads what is set up through useMoney, so restoreWallet) calls the
// same step "Not done yet".
//
// Promise: docs/decisions.md 2026-11-30 "Guided setup" row ("Next appears once that step is done") and the d15 row (the
// tax step "counts the step done only for an estimate that was made ... as /setup does"): a step is done on the bar when
// /setup would call it done; components/setup-steps.tsx header ("Next waits until the step is done"); goal 8 ("calls a
// step done that is not"). A fix that leaves the bar not done (or has Next carry what the next page needs) passes: the
// assertion is only "done implies the next page restores the wallet".
//
// Real: app/wallet/page.tsx (its connect handler runs), lib/auth/account.ts, lib/auth/wallet-binding.ts,
// lib/split/restore.ts. Faked: React's useState and useEffect (the page runs as a function), the Supabase client, the
// passkey kit, and the browser's window with a localStorage.
import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreWallet } from "../src/lib/split/restore";
import { browserStore } from "../src/lib/auth/wallet-binding";
import { withLedger } from "./fake-ledger";

type El = { type?: unknown; props?: { children?: unknown; onClick?: () => unknown; done?: unknown } };
function click(node: unknown, text: string): (() => unknown) | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = click(n, text);
      if (f) return f;
    }
    return null;
  }
  if (typeof node !== "object" || node === null) return null;
  const kids = (node as El).props?.children;
  const own = (Array.isArray(kids) ? kids : [kids]).filter((k) => typeof k === "string").join("");
  const f = (node as El).props?.onClick;
  if (typeof f === "function" && own.includes(text)) return f;
  return click(kids, text);
}
/** The `done` the page hands its setup bar. */
function barDone(node: unknown): unknown {
  if (Array.isArray(node)) {
    for (const n of node) {
      const d = barDone(n);
      if (d !== undefined) return d;
    }
    return undefined;
  }
  if (typeof node !== "object" || node === null) return undefined;
  const e = node as El;
  if (typeof e.type === "function" && (e.type as { name: string }).name === "SetupBar") return e.props?.done;
  return barDone(e.props?.children);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const A = { id: "A", email: "a@x.ng" };
const WALLET_A = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";

const auth = {
  getUser: async () => ({ data: { user: A }, error: null }),
  getSession: async () => ({ data: { session: { user: A } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
};

/** A passkey kit whose session is already open for WALLET_A, as it is right after the passkey prompt. */
const kitOf = () => ({
  events: { on: () => () => {} },
  disconnect: vi.fn(async () => {}),
  connectWallet: async (): Promise<{ contractId: string } | null> => ({ contractId: WALLET_A }),
  createWallet: async () => {
    throw new Error("not used");
  },
  rpc: undefined as unknown,
});

function browser(storageRefusesWrites: boolean) {
  const local = new Map<string, string>();
  const kit = kitOf();
  const localStorage = {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (storageRefusesWrites) throw new Error("QuotaExceededError");
      local.set(k, v);
    },
    removeItem: (k: string) => void local.delete(k),
  };
  return { local, kit, localStorage };
}

async function render(b: ReturnType<typeof browser>, states: unknown[]) {
  const effects: (() => unknown)[] = [];
  const setters: { i: number; v: unknown }[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [at < states.length ? states[at] : init, (v: unknown) => setters.push({ i: at, v })];
      },
      useEffect: (fn: () => unknown) => void effects.push(fn),
    };
  });
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve(withLedger(b.kit)) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", search: "?setup=1" },
    localStorage: b.localStorage,
  });
  const mod = await import("../src/app/wallet/page");
  return { tree: mod.default(), setters };
}

const lastState = (setters: { i: number; v: unknown }[]) => setters.filter((s) => s.i === 0).at(-1)?.v as { kind: string };

/** What the next setup page does to find the wallet: restoreWallet over the same browser storage and kit. */
async function nextPageFindsWallet(b: ReturnType<typeof browser>) {
  const r = await restoreWallet({ auth, getKit: async () => b.kit, store: browserStore, stale: () => false });
  return r?.kind;
}

describe("adversary d33: the wallet step's bar ticks a wallet the next step cannot find", () => {
  it("control: storage keeps the binding, so the bar is done and the next page restores the wallet", async () => {
    const b = browser(false);
    const first = await render(b, [{ kind: "idle" }, "Ada", A]);
    await click(first.tree, "I already have a wallet")!();
    const state = lastState(first.setters);
    expect(state.kind).toBe("connected");
    vi.resetModules();
    const page = await render(b, [state, "Ada", A]);
    expect(barDone(page.tree)).toBe(true);
    expect(await nextPageFindsWallet(b)).toBe("wallet");
  });

  it("storage refuses the write: a bar that says the wallet step is done must lead to a page that finds the wallet", async () => {
    const b = browser(true);
    const first = await render(b, [{ kind: "idle" }, "Ada", A]);
    await click(first.tree, "I already have a wallet")!();
    const state = lastState(first.setters);
    expect(state.kind).toBe("connected");
    vi.resetModules();
    const page = await render(b, [state, "Ada", A]);
    const done = barDone(page.tree);
    const found = await nextPageFindsWallet(b);
    // Done on the bar, and the page Next opens finds no wallet: the bar and /setup disagree. A bar that is not done
    // (the fix) needs nothing from the next page, so it passes.
    expect(done === true ? found : "wallet").toBe("wallet");
  });
});
