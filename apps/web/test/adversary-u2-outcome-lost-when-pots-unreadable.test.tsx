// A withdraw or move that went through, whose re-read then cannot reach the network (loadSplit answers kind "error", it
// does not throw), keeps its outcome on screen. The outcome is drawn inside the Withdraw/Move card, which is not drawn
// unless the split is "present", so the outcome vanishes (spec 1: "Nothing said is lost").
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { WALLET } from "./relay-fixtures";

function texts(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string") out.push(node);
  else if (typeof node === "object" && node !== null) texts((node as { props?: { children?: unknown } }).props?.children, out);
  return out;
}

afterEach(() => {
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const SPLIT = splitAddressFor(WALLET);
const POTS = { tax: BigInt(10_000), goal: BigInt(15_000), spend: BigInt(75_000) };
const CONFIG = { owner: WALLET, token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", taxBps: 1000, goalBps: 1500 };
const FORM = { deployTax: "", deployGoal: "", wdPot: "Spend", wdAmount: "", moveFrom: "Spend", moveTo: "Goal", moveAmount: "", newTax: "", newGoal: "" };
const present = { kind: "ready", wallet: WALLET, loaded: { kind: "present", split: SPLIT, pots: POTS, config: CONFIG } };
// The answer loadSplit gives (src/lib/split/actions.ts:56) when the network cannot be reached after the write.
const unreadable = { kind: "ready", wallet: WALLET, loaded: { kind: "error", split: SPLIT, message: "Caracal could not reach the Stellar network to look for your split contract. Check your connection and try again." } };
const DONE = "Your withdrawal went through.";

async function shown(view: unknown, note: unknown) {
  const states = [view, FORM, note, { id: "A", email: "a@x.ng" }];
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
  vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: {} }) }));
  vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "x", getKit: () => Promise.resolve({}) }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
  vi.stubGlobal("window", { location: { search: "?view=pots" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const mod = await import("../src/app/split/page");
  return texts(mod.default()).some((x) => x.includes(DONE));
}

describe("a write's outcome when the pots cannot be read afterwards", () => {
  it("control: with the pots readable the withdraw outcome is shown", async () => {
    expect(await shown(present, { said: { tone: "good", text: DONE }, of: "withdraw" })).toBe(true);
  });
  it("control: a note with no form keeps the page foot even when the pots are unreadable", async () => {
    expect(await shown(unreadable, { said: { tone: "good", text: DONE } })).toBe(true);
  });
  it("the withdraw outcome is still shown when the pots are unreadable", async () => {
    expect(await shown(unreadable, { said: { tone: "good", text: DONE }, of: "withdraw" })).toBe(true);
  });
  it("the move outcome is still shown when the pots are unreadable", async () => {
    expect(await shown(unreadable, { said: { tone: "good", text: DONE }, of: "move" })).toBe(true);
  });
});
