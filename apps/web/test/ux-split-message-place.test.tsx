// The Withdraw and Move forms each show their own outcome beside their own button, not in one slot below Move.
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
const MSG = "The Spend pot holds 165.00 USDC, which is less than that.";

async function order(note: unknown) {
  const states = [present, FORM, note, { id: "A", email: "a@x.ng" }];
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
  vi.stubGlobal("window", { location: { search: "" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const mod = await import("../src/app/split/page");
  const t = texts(mod.default());
  const at = (s: string) => t.findIndex((x) => x.includes(s));
  return {
    msg: t.findIndex((x) => x === MSG),
    withdraw: at("Withdraw with my passkey"),
    moveHead: at("Move between pots"),
    move: at("Move with my passkey"),
    confirm: at("Confirm your new split"),
    network: at("Network: Stellar"),
  };
}

describe("where a pots message appears", () => {
  it("a withdraw error sits right after the Withdraw button, above the Move form", async () => {
    const o = await order({ said: { tone: "bad", text: MSG }, of: "withdraw" });
    expect(o.msg).toBeGreaterThan(o.withdraw);
    expect(o.msg).toBeLessThan(o.moveHead);
  });
  it("a move error sits right after the Move button, above the split confirmation", async () => {
    const o = await order({ said: { tone: "bad", text: MSG }, of: "move" });
    expect(o.msg).toBeGreaterThan(o.move);
    expect(o.msg).toBeLessThan(o.confirm);
  });
  it("a message about no form (a hold, a deploy) keeps the page foot", async () => {
    const o = await order({ said: { tone: "bad", text: MSG } });
    expect(o.msg).toBeGreaterThan(o.confirm);
    expect(o.msg).toBeLessThan(o.network);
  });
});
