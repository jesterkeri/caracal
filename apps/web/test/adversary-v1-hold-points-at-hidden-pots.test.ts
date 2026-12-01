// Adversary v1: the split page hides parts with CSS per view (globals.css .split-v-*), but the hold and stale messages
// (lib/split/write-guard.ts holdText, STALE_TEXT) still tell the person to "Check the pots above" and "press Refresh",
// and the page still offers "I have checked the pots". In the default view and the confirm view the pots section
// (.split-pots, which holds the pots and the Refresh button) is display:none, so the instruction points at nothing,
// while the button beside it releases the guard that exists to stop a write being signed twice.
//
// Spec: the hold message is "Check the pots above before you repeat it" (write-guard.ts holdText); the change's own
// promise is that "every write, guard, hold and message on the split page is meant to be unchanged", so a person can
// still act on a hold or warning about an earlier write.
// Real: the split page tree, write-guard.ts, the real globals.css rules. Faked: the wallet kit, React state (the way
// split-page.test.tsx does it), localStorage.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { WALLET } from "./relay-fixtures";

type El = { props?: { children?: unknown; className?: unknown; onClick?: unknown } };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const SPLIT = splitAddressFor(WALLET);
const POTS = { tax: BigInt(10_000), goal: BigInt(15_000), spend: BigInt(75_000) };
const CONFIG = { owner: WALLET, token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", taxBps: 1000, goalBps: 1500 };
const ME = { id: "A", email: "a@x.ng" };
const FORM = { deployTax: "", deployGoal: "", wdPot: "Spend", wdAmount: "", moveFrom: "Spend", moveTo: "Goal", moveAmount: "", newTax: "", newGoal: "" };
const present = { kind: "ready", wallet: WALLET, loaded: { kind: "present", split: SPLIT, pots: POTS, config: CONFIG } };

/** The classes globals.css hides inside each view's wrapper, read from the stylesheet itself. */
function hiddenIn(view: string): Set<string> {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const out = new Set<string>();
  for (const m of css.matchAll(/\.split-v-(\w+) :is\(([^)]*)\)/g)) {
    if (m[1] === view) m[2].split(",").forEach((c) => out.add(c.trim().replace(/^\./, "")));
  }
  return out;
}
const isHidden = (node: object, hidden: Set<string>) =>
  String((node as El).props?.className ?? "")
    .split(/\s+/)
    .some((c) => hidden.has(c));

/** The text a person can see: sections the view hides with display:none are skipped. */
function visibleText(node: unknown, hidden: Set<string>, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => visibleText(n, hidden, out));
  else if (typeof node === "string") out.push(node);
  else if (typeof node === "object" && node !== null && !isHidden(node, hidden)) visibleText((node as El).props?.children, hidden, out);
  return out;
}
/** Whether a button with this label is on screen (not inside a hidden section). */
function visibleButton(node: unknown, hidden: Set<string>, label: string): boolean {
  if (Array.isArray(node)) return node.some((n) => visibleButton(n, hidden, label));
  if (typeof node !== "object" || node === null || isHidden(node, hidden)) return false;
  const kids = (node as El).props?.children;
  if (typeof (node as El).props?.onClick === "function" && visibleText(kids, hidden).join("").trim() === label) return true;
  return visibleButton(kids, hidden, label);
}

async function pageWith(search: string, states: unknown[], local: Map<string, string>) {
  vi.resetModules(); // a fresh page module per render, so its state stub starts at the first useState
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        return [at < states.length ? states[at] : init, () => {}];
      },
      useEffect: () => {},
    };
  });
  const auth = { getUser: async () => ({ data: { user: ME }, error: null }), getSession: async () => ({ data: { session: { user: ME } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) };
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ rpc: {} }) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  vi.stubGlobal("window", {
    location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", search },
    localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) },
  });
  return (await import("../src/app/split/page")).default();
}

// An earlier write's record this browser cannot read (storage written by an older Caracal): holdText's "unknown-expiry".
const unreadableRecord = () => new Map([[`caracal.split.write.${SPLIT}`, "not a record"]]);
// States in page order: view, form, note, account, tick, seenLedger, guardBy.
const held = [present, FORM, {}, ME, 0, null, null];
// An earlier write asks the pots be read past ledger 5000; the pots shown carry no ledger (a lagging read): reason "stale".
const stale = [present, FORM, {}, ME, 0, null, 5000];

const VIEWS: [string, string, string][] = [
  ["the split alone (the default)", "", "split"],
  ["the confirm step (Money's Save split)", "?tax=15&goal=40", "confirm"],
];

describe("a hold or warning never tells the person to use pots the view hides", () => {
  for (const [name, search, view] of VIEWS) {
    it(`${name}: the unknown-earlier-write hold says the pots are above`, async () => {
      const tree = await pageWith(search, held, unreadableRecord());
      const t = visibleText(tree, hiddenIn(view)).join(" ").replace(/\s+/g, " ");
      expect(t).toMatch(/Check the pots above/); // the hold is on screen
      expect(t, "the hold says to check the pots above, and this view shows no pots").toContain("Your pots (USDC)");
    });
    it(`${name}: the stale-pots warning says press Refresh`, async () => {
      const tree = await pageWith(search, stale, new Map());
      const hidden = hiddenIn(view);
      expect(visibleText(tree, hidden).join(" ")).toMatch(/press Refresh/); // the warning is on screen
      expect(visibleButton(tree, hidden, "Refresh"), "the warning says to press Refresh, and this view hides the Refresh button").toBe(true);
    });
  }
  it("control: in the pots view the same hold has its pots and the same warning has its Refresh button", async () => {
    const hidden = hiddenIn("pots");
    const a = visibleText(await pageWith("?view=pots", held, unreadableRecord()), hidden).join(" ").replace(/\s+/g, " ");
    expect(a).toMatch(/Check the pots above/);
    expect(a).toContain("Your pots (USDC)");
    expect(visibleButton(await pageWith("?view=pots", stale, new Map()), hidden, "Refresh")).toBe(true);
  });
});
