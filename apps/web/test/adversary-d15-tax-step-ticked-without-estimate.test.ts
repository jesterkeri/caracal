// Adversary d15: the guided setup's step bar on /tax ticks "Estimate your tax" and offers Finish as soon as the
// estimate request is answered, also when the answer is "no estimate" (the first press only lists the payments the
// person must answer for, or the estimate was refused).
//
// Promise: docs/decisions.md 2026-11-30 "Guided setup": "Next appears once that step is done (wallet connected, split
// read present, a tax estimate run)", and /setup counts the tax step done only from a saved estimate (taxSeen, written
// by the Tax page only for status "ok"). Standing rule: a page never claims what it does not know. components/setup-steps.tsx
// header: "Next waits until the step is done".
//
// The page passes done={run.kind === "done"} (app/tax/page.tsx), and run is "done" for every outcome the server
// returns, "refused", "unavailable" and "no-contract" included. Real: the /tax page, the real SetupBar, and the real
// tax pipeline answering a constructed payment (the t1 harness encoder). Faked: React's state and effects, the
// browser's window, and fetch.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KNOWN_WALLETS_KEY } from "../src/lib/auth/wallet-binding";
import { runTaxEstimate } from "../src/lib/tax/pipeline";
import { WALLET, chain, deps, payment, req } from "./adversary-t1-harness";
import { all, text, type El } from "./adversary-d1-harness";

// @caracal/tax does not resolve through the node_modules links: it is served from the workspace's own source.
vi.mock("@caracal/tax", () => import("../../../packages/tax/src/index"));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.resetModules();
});

/** Renders the tree a component returns, running function components inside it (the bar is one). */
function expand(n: unknown): unknown {
  if (Array.isArray(n)) return n.map(expand);
  if (typeof n !== "object" || n === null || !("type" in n)) return n;
  const e = n as El;
  if (typeof e.type === "function") return expand((e.type as (p: unknown) => unknown)(e.props));
  return { ...e, props: { ...e.props, children: expand(e.props.children) } };
}

/** The real /tax page opened as a setup step (?setup=1), answering every estimate request with `answer`. */
async function mount(answer: unknown) {
  const states = new Map<number, unknown>();
  let at = 0;
  let first = true;
  const effects: (() => unknown)[] = [];
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return {
      ...actual,
      default: actual,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
      useState: (init: unknown) => {
        const i = at++;
        if (!states.has(i)) states.set(i, init);
        return [states.get(i), (v: unknown) => void states.set(i, typeof v === "function" ? (v as (p: unknown) => unknown)(states.get(i)) : v)];
      },
      useEffect: (fn: () => unknown) => {
        if (first) effects.push(fn);
      },
    };
  });
  const auth = {
    getUser: async () => ({ data: { user: { id: "A", email: "a@x.ng" } }, error: null }),
    getSession: async () => ({ data: { session: {} } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  const store = new Map<string, string>([[KNOWN_WALLETS_KEY, JSON.stringify({ A: WALLET })]]);
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", search: "?setup=1" },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  });
  vi.stubGlobal("fetch", async () => Response.json(answer));
  const mod = await import("../src/app/tax/page");
  const render = () => {
    at = 0;
    return mod.default();
  };
  render();
  first = false;
  effects.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 30));
  const press = async () => {
    const radios = all(render()).filter((e) => e.type === "input" && e.props.type === "radio");
    (radios[0]!.props.onChange as () => void)();
    const button = all(render()).filter((e) => e.type === "button")[0]!;
    await (button.props.onClick as () => Promise<void>)();
    await new Promise((r) => setTimeout(r, 30));
  };
  /** The step bar as the person sees it: its words and its links. */
  const bar = () => {
    const nav = all(expand(render())).find((e) => e.type === "nav" && e.props["aria-label"] === "Setup steps");
    return nav ? { words: text(nav), links: all(nav).filter((e) => e.type === "a").map((e) => [text(e), e.props.href]) } : null;
  };
  return { press, bar };
}

describe("adversary d15: the setup bar on /tax calls the tax step done without an estimate", () => {
  it("control: before Estimate is pressed the step is not ticked and only Skip for now leads on", async () => {
    const { bar } = await mount({});
    const b = bar()!;
    expect(b.words).not.toContain("✓");
    expect(b.links).toEqual([
      ["Back", "/split?setup=1"],
      ["Skip for now", "/home"],
    ]);
  });

  it("control: a real estimate (status ok) ticks the step and offers Finish", async () => {
    const outcome = await runTaxEstimate(req, deps(chain([])));
    expect(outcome.status).toBe("ok");
    const { press, bar } = await mount(outcome);
    await press();
    const b = bar()!;
    expect(b.words).toContain("✓Estimate your tax");
    expect(b.links).toContainEqual(["Finish", "/home"]);
  });

  it("does not tick the step when the first Estimate only listed payments to answer for (no estimate was made)", async () => {
    const outcome = await runTaxEstimate(req, deps(chain([payment("2026-11-25T21:17:43Z", 10_000_000_000)])));
    expect(outcome.status).toBe("refused");
    const { press, bar } = await mount(outcome);
    await press();
    const b = bar()!;
    expect(b.words).not.toContain("✓");
    expect(b.links.map((l) => l[0])).not.toContain("Finish");
  });
});
