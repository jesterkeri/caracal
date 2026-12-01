// The guided setup (Joshua, 30 Nov): /setup ticks what is done and offers the first step that is not, someone already
// set up goes to Home, and each step's page shows a bar with Back and Next while it is a setup step (?setup=1).
// Real: components/setup-steps.tsx, app/setup/page.tsx. Faked: React's hooks (the page runs as a function), the
// useMoney reads, and window.location.
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, text, type El } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown, effects: [] as (() => void)[] }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return {
    ...real,
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    useEffect: (f: () => void) => void state.effects.push(f),
  };
});
vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));

afterEach(() => {
  vi.unstubAllGlobals();
  state.effects.length = 0;
});

function at(search: string) {
  const replace = vi.fn();
  vi.stubGlobal("window", { location: { search, replace } });
  return replace;
}

/** Renders the tree a component returns, running function components inside it (the bar is one). */
function expand(n: unknown): unknown {
  if (Array.isArray(n)) return n.map(expand);
  if (typeof n !== "object" || n === null || !("type" in n)) return n;
  const e = n as El;
  if (typeof e.type === "function") return expand((e.type as (p: unknown) => unknown)(e.props));
  const kids = e.props.children;
  return { ...e, props: { ...e.props, children: expand(kids) } };
}

const links = (n: unknown) => all(n).filter((e) => e.type === "a").map((e) => [text(e), e.props.href]);

describe("SetupBar", () => {
  it("is not shown outside setup", async () => {
    at("");
    const { SetupBar } = await import("../src/components/setup-steps");
    expect(expand(SetupBar({ step: 1, done: true }))).toBeNull();
  });

  it("step 1 not done: Back to the steps, no Next yet", async () => {
    at("?setup=1");
    const { SetupBar } = await import("../src/components/setup-steps");
    const t = expand(SetupBar({ step: 1, done: false }));
    expect(text(t)).toContain("Step 1 of 2");
    expect(text(t)).toContain("Create your wallet below to go on.");
    expect(links(t)).toEqual([["Back", "/setup?steps=1"]]);
  });

  it("step 1 done: Back to the steps, Next to step 2", async () => {
    at("?setup=1");
    const { SetupBar } = await import("../src/components/setup-steps");
    expect(links(expand(SetupBar({ step: 1, done: true })))).toEqual([
      ["Back", "/setup?steps=1"],
      ["Next", "/split?setup=1"],
    ]);
  });

  it("step 2 (the last) done: Back to step 1, Finish to Home, and the step is ticked", async () => {
    at("?setup=1");
    const { SetupBar } = await import("../src/components/setup-steps");
    const t = expand(SetupBar({ step: 2, done: true }));
    expect(links(t)).toEqual([
      ["Back", "/wallet?setup=1"],
      ["Finish", "/home"],
    ]);
    expect(text(t)).toContain("✓Set up your split");
    expect(text(t)).toContain("Step 2 of 2");
  });

  it("step 2 not done: no way past it (no Skip), Finish waits", async () => {
    at("?setup=1");
    const { SetupBar } = await import("../src/components/setup-steps");
    const t = expand(SetupBar({ step: 2, done: false }));
    expect(links(t)).toEqual([["Back", "/wallet?setup=1"]]);
    const finish = all(t).find((e) => e.type === "button" && text(e).includes("Finish"));
    expect(finish?.props.disabled).toBe(true);
    expect(text(t)).not.toContain("Skip");
  });

  it("the tax estimate is not a setup step", async () => {
    const { SETUP_STEPS } = await import("../src/components/setup-steps");
    expect(SETUP_STEPS.map((s) => s.href)).toEqual(["/wallet", "/split"]);
  });
});

const account = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.ng" };
const present = { kind: "read", loaded: { kind: "present", split: "C", pots: {}, config: {}, ledger: 1 } };
const absent = { kind: "read", loaded: { kind: "absent", split: "C", ledger: 1 } };
const money = (who: unknown, split: unknown, taxSeen: unknown = null) => ({ who, split, taxSeen, retry: () => {} });

async function setupPage(search = "") {
  const replace = at(search);
  const { default: SetupPage } = await import("../src/app/setup/page");
  const t = SetupPage();
  state.effects.forEach((f) => f());
  return { t, replace };
}

describe("/setup", () => {
  it("no wallet: step 1 is next, nothing ticked, no redirect", async () => {
    state.money = money({ kind: "no-wallet", account }, { kind: "loading" });
    const { t, replace } = await setupPage();
    expect(links(t)).toEqual([["Start", "/wallet?setup=1"]]);
    expect(text(t)).not.toContain("✓");
    expect(replace).not.toHaveBeenCalled();
  });

  it("wallet but no split: step 1 ticked, continue with step 2", async () => {
    state.money = money({ kind: "ready", account, wallet: "C1" }, absent);
    const { t, replace } = await setupPage();
    expect(links(t)).toEqual([["Continue with step 2", "/split?setup=1"]]);
    expect(text(t)).toContain("✓Create your passkey wallet");
    expect(replace).not.toHaveBeenCalled();
  });

  it("wallet and split set up: goes to Home (no tax estimate needed)", async () => {
    state.money = money({ kind: "ready", account, wallet: "C1" }, present);
    const { replace } = await setupPage();
    expect(replace).toHaveBeenCalledWith("/home");
  });

  it("came back to the steps on purpose (?steps=1): no redirect, both steps ticked, Home offered", async () => {
    state.money = money({ kind: "ready", account, wallet: "C1" }, present);
    const { t, replace } = await setupPage("?steps=1");
    expect(replace).not.toHaveBeenCalled();
    expect(links(t)).toEqual([["Go to Home", "/home"]]);
    expect(text(t)).toContain("✓Create your passkey wallet");
    expect(text(t)).toContain("✓Set up your split");
    expect(text(t)).not.toContain("Estimate your tax");
  });

  it("a split that could not be read is not called done or missing: it says so, with Try again, and does not go to Home", async () => {
    state.money = money({ kind: "ready", account, wallet: "C1" }, { kind: "read", loaded: { kind: "error", split: "C", message: "The network could not be read." } });
    const { t, replace } = await setupPage();
    expect(text(t)).toContain("Could not be checked just now");
    expect(text(t)).toContain("The network could not be read.");
    expect(replace).not.toHaveBeenCalled();
  });

  it("a sign-in or wallet problem is shown, with no steps offered", async () => {
    state.money = money({ kind: "problem", message: "Caracal could not verify your sign-in." }, { kind: "loading" });
    const { t } = await setupPage();
    expect(text(t)).toContain("Caracal could not verify your sign-in.");
    expect(links(t)).toEqual([]);
  });
});
