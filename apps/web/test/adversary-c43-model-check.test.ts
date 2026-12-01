// Adversary c43: a model check of the whole cash-out page. No defect was found; kept as a regression check.
//
// Spec: docs/decisions.md cash-out rows (c1 to c42, Codex cash-out R1 and R2), src/lib/anchor/send-guard.ts header and
// src/app/cashout/page.tsx. Goals: (1) a second USDC payment while an earlier one may still land, or a payment for terms
// that were not on screen at the press; (2) a cash-out offered on a balance read before a payment that landed; (3) text
// that says a payment can no longer land, was confirmed, or did not leave the wallet when that is not so; (4) a page that
// stays disabled or busy once everything is healthy again.
//
// Method: seeded random sequences of actions against the real page and src/lib/anchor/* (through the c2 hook runtime):
// typing, Continue, Send, Start again, "I have checked my balance", ledger and balance and anchor reads that are slow, lagging,
// failing or never answering, the anchor changing its account, memo, amount or status (or refusing the session), the kit
// answering ok, cancelled, refused, unknown, never or very late, storage refusing reads or writes, a reload (the same storage
// and clock, locks let go). After every action the model checks: no payment is signed while an earlier unknown one may still
// land (the network's ledger past its closeBy, an RPC may lag but never run ahead); the anchor's record at the signing is
// the one the person saw at the press (status, account, memo, amount); the balance on screen at the press includes every
// earlier payment that landed; no button that starts or sends is enabled while an unknown payment may land; the page never
// says "can no longer reach the network" too early, "confirmed on Stellar" with no payment, or "nothing left your wallet"
// over an unknown or confirmed one; "read just now" is never over a balance from before a landed payment. At the end, with
// everything healthy for 10 minutes, a typed amount must have an enabled Continue and no send may still be waiting.
//
// Real: the page and src/lib/anchor/*. Faked: anchor (fetch stub), kit, RPC, popup, storage, Web Locks.
// Run more seeds with SEEDS=300 SEED0=0 (batches of 300 or fewer, the harness leaks memory per reload).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonLabels, buttons, clickButton, find, label, mount, text, tick, unmock, type World } from "./adversary-c2-harness";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  unmock();
});

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Call = { exp: number; kind: string; ledger: number; trace: number; lands: boolean; landLedger: number };
const ACCTS = ["GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", "GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCELWSGP6EFAAGJYZE"];

const heldLocks = new Set<string>();
const myLocks = {
  async request(name: string, options: unknown, cb: (lock: unknown) => Promise<unknown>) {
    void options;
    if (heldLocks.has(name)) return cb(null);
    heldLocks.add(name);
    try {
      return await cb({ name, mode: "exclusive" });
    } finally {
      heldLocks.delete(name);
    }
  },
};

const flags = { read: false, write: false };
const cover = { just: 0, noLonger: 0, mayLand: 0 };
const SEEDS = Number(process.env.SEEDS ?? 60);
const SEED0 = Number(process.env.SEED0 ?? 0);
class FlakyMap extends Map<string, string> {
  override get(k: string) {
    if (flags.read) throw new Error("storage denied");
    return super.get(k);
  }
  override set(k: string, v: string) {
    if (flags.write) throw new Error("storage denied");
    return super.set(k, v);
  }
  override delete(k: string) {
    if (flags.write) throw new Error("storage denied");
    return super.delete(k);
  }
}

async function run(seed: number, steps: number) {
  flags.read = false;
  flags.write = false;
  Object.defineProperty(globalThis.navigator, "locks", { value: myLocks, configurable: true });
  heldLocks.clear();
  const rnd = prng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const T0 = Date.now();
  let lag = 0;
  let maxLag = 0;
  let rpcDown = false;
  let rpcHang = false;
  let statusHang = false;
  let balMode: "ok" | "null" | "hang" = "ok";
  const delays = [0, 0, 150, 900, 2500, 7000];
  const dFetch = pick(delays);
  const dRpc = pick(delays);
  const dBal = pick(delays);
  const sleep = (ms: number) => (ms === 0 ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, Math.floor(rnd() * ms))));
  const trueLedger = () => 1000 + Math.floor((Date.now() - T0) / 5000);
  const rpc = {
    getLatestLedger: async () => {
      await sleep(dRpc);
      if (rpcDown) throw new Error("rpc down");
      if (rpcHang) return new Promise<never>((_, rej) => setTimeout(() => rej(new Error("rpc hung")), 16_000));
      return { sequence: Math.max(1, trueLedger() - lag) };
    },
  };
  const store = new FlakyMap();
  const calls: Call[] = [];
  const trace: string[] = [];
  const violations: string[] = [];
  let nextOutcome = "ok";
  let code = 200;
  let currentWorld: World | null = null;
  let txnState: Record<string, unknown> = {};
  let pressText = "";
  let pressLedger = 0;

  const submit = (...args: unknown[]) => {
    const opts = args[1] as { expiration: number } | undefined;
    const kind = nextOutcome;
    const w = currentWorld!.txn;
    // B: the anchor's record now must be what the person saw when they pressed Send.
    if (w.status !== "pending_user_transfer_start") violations.push(`call ${calls.length + 1}: signed while the anchor status is ${String(w.status)}`);
    for (const k of ["withdraw_anchor_account", "withdraw_memo", "amount_in"] as const) {
      if (!pressText.includes(String(w[k]))) violations.push(`call ${calls.length + 1}: signed with ${k}=${String(w[k])} which was not on screen at the press`);
    }
    // A: no earlier payment of unknown outcome may still be able to land.
    for (const [i, c] of calls.entries()) {
      if (["relay502", "hang", "late"].includes(c.kind) && trueLedger() <= c.exp) violations.push(`call ${calls.length + 1}: earlier call ${i + 1} (${c.kind}) may still land (ledger ${trueLedger()} <= closeBy ${c.exp})`);
    }
    // C: the balance on screen at the press must include every earlier payment that landed before it.
    const shown = /USDC in the wallet: ([0-9.]+) USDC/.exec(pressText)?.[1];
    const expected = 90 - 2 * calls.filter((c) => c.lands && c.landLedger <= pressLedger - 1).length;
    if ((shown === undefined && expected !== 90) || (shown !== undefined && Number(shown) > expected)) violations.push(`call ${calls.length + 1}: balance on screen at the press was ${String(shown)} USDC, but earlier payments that landed leave ${expected} USDC (press at ledger ${pressLedger})`);
    const exp = opts?.expiration ?? -1;
    const L = trueLedger();
    if (exp < L) {
      calls.push({ exp, kind: "expired", ledger: L, trace: trace.length, lands: false, landLedger: 0 });
      return Promise.resolve({ success: false, error: { code: 5001, message: "Re-simulation failed: signature expired" } });
    }
    const lands = kind === "ok" || kind === "okNoLedger" || kind === "late" || ((kind === "relay502" || kind === "hang") && rnd() < 0.5);
    const landLedger = kind === "ok" || kind === "okNoLedger" ? L : L + 3 + Math.floor(rnd() * 3);
    calls.push({ exp, kind, ledger: L, trace: trace.length, lands, landLedger });
    const ok = () => (kind === "okNoLedger" ? { success: true, hash: "cb".repeat(32) } : { success: true, hash: "cb".repeat(32), ledger: landLedger });
    if (kind === "ok" || kind === "okNoLedger") return new Promise((r) => setTimeout(() => r(ok()), Math.floor(rnd() * 3000)));
    if (kind === "cancel") return Promise.resolve({ success: false, error: { code: 4004, message: "cancelled" } });
    if (kind === "refused") return Promise.resolve({ success: false, error: { code: 5003, message: "The fee relayer refused this transaction (INVALID_PARAMS). Nothing was sent. Try again." } });
    if (kind === "relay502") return Promise.resolve({ success: false, error: { code: 5003, message: "The fee relayer did not answer. Check your activity before trying again." } });
    if (kind === "late") return new Promise((r) => setTimeout(() => r(ok()), 200_000));
    return new Promise(() => {});
  };

  const open = async () => {
    const m = await mount({ store, rpc, submit, txnStatusCode: () => code, txn: { ...txnState }, hang: (u) => statusHang && u.includes("/sep24/transaction?") });
    currentWorld = m.world;
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (...a: Parameters<typeof fetch>) => {
      await sleep(dFetch);
      return inner(...a);
    });
    m.world.kit.readBalance.mockImplementation(async () => {
      await sleep(dBal);
      if (balMode === "null") return null;
      if (balMode === "hang") return new Promise((r) => setTimeout(() => r(null), 20_000));
      const R = Math.max(1, trueLedger() - lag);
      return BigInt(900_000_000 - 20_000_000 * calls.filter((c) => c.lands && c.landLedger <= R).length);
    });
    return m;
  };
  let m = await open();
  txnState = m.world.txn;
  const w = () => currentWorld!.txn;
  const labels = () => buttonLabels(m.rt.tree);

  for (let i = 0; i < steps; i++) {
    const a = rnd() < 0.12 ? 100 : rnd() < 0.35 ? 99 : Math.floor(rnd() * 27);
    let name = "";
    try {
      switch (a) {
        case 0:
        case 1:
          name = "tick3.1s";
          await tick(3100);
          break;
        case 2:
          name = "tick20s";
          await tick(20_000);
          break;
        case 3:
          name = "tick100s";
          await tick(100_000);
          break;
        case 4:
          name = "tick400s";
          await tick(400_000);
          break;
        case 5: {
          name = "typeAmount";
          const inp = find(m.rt.tree, (e) => e.type === "input")[0];
          inp?.props?.onChange?.({ target: { value: "2" } });
          await tick(10);
          break;
        }
        case 6:
        case 7:
          name = "Continue";
          if (labels().some((l) => /Continue to the anchor/.test(l))) {
            try {
              void clickButton(m.rt.tree, /Continue to the anchor/);
            } catch {
              /* disabled */
            }
          }
          await tick(pick([0, 20, 200, 1500]));
          break;
        case 8:
        case 9:
        case 10:
          name = "Send";
          pressText = text(m.rt);
          pressLedger = trueLedger();
          if (labels().some((l) => /^Send /.test(l))) {
            try {
              void clickButton(m.rt.tree, /^Send /);
            } catch {
              /* disabled */
            }
          }
          await tick(pick([0, 5, 50, 500, 2000]));
          break;
        case 11:
          name = "StartAgain";
          try {
            void clickButton(m.rt.tree, /^Start again$/);
          } catch {
            /* none */
          }
          await tick(100);
          break;
        case 12:
          name = "StartAnother";
          try {
            void clickButton(m.rt.tree, /Start another cash-out/);
          } catch {
            /* none */
          }
          await tick(100);
          break;
        case 13:
          name = "Checked";
          try {
            void clickButton(m.rt.tree, /I have checked my balance/);
          } catch {
            /* none */
          }
          await tick(100);
          break;
        case 14:
          name = "anchorStatus";
          w().status = pick(["incomplete", "pending_user_transfer_start", "pending_user_transfer_start", "pending_anchor", "completed", "expired", "pending_user", "error", "refunded"]);
          break;
        case 15:
          name = "anchorAccount";
          w().withdraw_anchor_account = pick(ACCTS);
          break;
        case 16:
          name = "anchorMemoAmount";
          if (rnd() < 0.5) w().withdraw_memo = pick(["6604750969419921559", "123"]);
          else w().amount_in = pick(["2.0000000", "3.0000000"]);
          break;
        case 17:
          name = "statusCode";
          code = pick([200, 200, 403, 503]);
          break;
        case 18:
          name = "nextOutcome";
          nextOutcome = pick(["ok", "cancel", "refused", "relay502", "late", "ok", "ok", "hang", "okNoLedger"]);
          break;
        case 19:
          name = "rpcLag/down";
          lag = pick([0, 0, 3, 40]);
          maxLag = Math.max(maxLag, lag);
          rpcDown = rnd() < 0.2;
          if (rpcDown) setTimeout(() => (rpcDown = false), 30_000);
          break;
        case 20:
          name = "reload";
          txnState = { ...w() };
          m.rt.unmount();
          heldLocks.clear(); // a reloaded tab's locks are let go
          flags.read = false;
          flags.write = false;
          {
            const now = Date.now();
            unmock();
            vi.useFakeTimers();
            vi.setSystemTime(now); // the network's ledger never runs backwards
          }
          m = await open();
          break;
        case 24:
          name = "statusHang";
          statusHang = rnd() < 0.5;
          if (statusHang) setTimeout(() => (statusHang = false), 60_000);
          break;
        case 25:
          name = "balMode";
          balMode = pick(["ok", "null", "hang", "ok"]);
          if (balMode !== "ok") setTimeout(() => (balMode = "ok"), 60_000);
          break;
        case 26:
          name = "rpcHang";
          rpcHang = rnd() < 0.5;
          if (rpcHang) setTimeout(() => (rpcHang = false), 40_000);
          break;
        case 22:
        case 23:
          name = "storage";
          if (a === 22) {
            flags.write = true;
            setTimeout(() => (flags.write = false), 20_000);
          } else {
            flags.read = true;
            setTimeout(() => (flags.read = false), 20_000);
          }
          break;
        case 100: {
          name = "unknownScenario";
          nextOutcome = pick(["relay502", "relay502", "hang", "late"]);
          const inp = find(m.rt.tree, (e) => e.type === "input")[0];
          if (inp) {
            inp.props?.onChange?.({ target: { value: "2" } });
            await tick(10);
            try {
              void clickButton(m.rt.tree, /Continue to the anchor/);
            } catch {
              /* disabled */
            }
            await tick(100);
            w().status = "pending_user_transfer_start";
            await tick(3100);
          }
          if (labels().some((l) => /^Send /.test(l))) {
            pressText = text(m.rt);
            pressLedger = trueLedger();
            try {
              void clickButton(m.rt.tree, /^Send /);
            } catch {
              /* disabled */
            }
            await tick(pick([2000, 30_000, 100_000, 130_000, 330_000]));
          }
          break;
        }
        case 99: {
          name = "drive";
          const inp = find(m.rt.tree, (e) => e.type === "input")[0];
          if (inp) {
            inp.props?.onChange?.({ target: { value: "2" } });
            await tick(10);
            try {
              void clickButton(m.rt.tree, /Continue to the anchor/);
            } catch {
              /* disabled */
            }
            await tick(100);
            w().status = "pending_user_transfer_start";
            await tick(3100);
          } else if (labels().some((l) => /^Send /.test(l))) {
            pressText = text(m.rt);
            pressLedger = trueLedger();
            try {
              void clickButton(m.rt.tree, /^Send /);
            } catch {
              /* disabled */
            }
            await tick(pick([0, 5, 50, 500, 2000]));
          } else if (labels().some((l) => /Start another cash-out|^Start again$/.test(l))) {
            try {
              void clickButton(m.rt.tree, /Start another cash-out|^Start again$/);
            } catch {
              /* none */
            }
            await tick(100);
          } else await tick(5000);
          break;
        }
        default:
          name = "tick1s";
          await tick(1000);
      }
    } catch (e) {
      violations.push(`action ${name} threw: ${String(e)}`);
    }
    trace.push(`${name}@${trueLedger()}`);
    {
      const t = text(m.rt);
      const mayLand = calls.filter((c) => ["relay502", "hang", "late"].includes(c.kind) && trueLedger() <= c.exp);
      const enabled = buttons(m.rt.tree).filter((b) => !b.props?.disabled).map(label);
      if (mayLand.length) {
        const bad = enabled.filter((l) => /^Send |Continue to the anchor|Start another cash-out/.test(l));
        if (bad.length) violations.push(`after ${name}: [${bad.join(" | ")}] offered while an earlier payment may still land (ledger ${trueLedger()}, closeBy ${mayLand.map((c) => c.exp).join(",")})`);
      }
      if (/can no longer reach the network|can no longer go through now/.test(t) && mayLand.length) violations.push(`after ${name}: page says the payment can no longer land while it can (ledger ${trueLedger()} <= closeBy ${mayLand.map((c) => c.exp).join(",")})`);
      const jj = /is ([0-9.]+) USDC now \(read just now\)/.exec(t)?.[1];
      if (/read just now/.test(t)) cover.just++;
      if (/can no longer reach the network/.test(t)) cover.noLonger++;
      if (mayLand.length) cover.mayLand++;
      if (jj !== undefined) {
        const sure = calls.filter((c) => c.lands && c.landLedger <= trueLedger() - maxLag - 8).length;
        if (Number(jj) > 90 - 2 * sure) violations.push(`after ${name}: page says ${jj} USDC "read just now" but ${sure} landed payments leave ${90 - 2 * sure}`);
      }
      const last = calls[calls.length - 1];
      if (/Nothing left your wallet|cancelled the passkey prompt. Nothing was sent|The USDC payment was not sent/.test(t) && last && ["relay502", "hang", "late", "ok", "okNoLedger"].includes(last.kind)) violations.push(`after ${name}: page says nothing left the wallet but the last payment was ${last.kind}`);
      if (/was confirmed on Stellar/.test(t) && !calls.some((c) => c.kind === "ok" || c.kind === "okNoLedger" || c.kind === "late")) violations.push(`after ${name}: page says a payment was confirmed but none was`);
    }
    if (violations.length) break;
  }
  // liveness: everything healthy for 10 minutes
  lag = 0;
  rpcDown = false;
  rpcHang = false;
  statusHang = false;
  balMode = "ok";
  code = 200;
  flags.read = false;
  flags.write = false;
  await tick(600_000);
  const cont = find(m.rt.tree, (e) => e.type === "button" && /Continue to the anchor/.test(String(e.props?.children)))[0];
  if (/You send/.test(text(m.rt)) && cont?.props?.disabled === true) violations.push("liveness: Continue stays disabled with everything healthy for 10 minutes");
  if (buttons(m.rt.tree).some((b) => /Waiting for your passkey/.test(label(b)))) violations.push("liveness: still waiting for a passkey after 10 minutes");
  const final = { labels: labels().join(" | ") };
  m.rt.unmount();
  return { violations, trace, calls, final };
}

describe("adversary c43: model check of the cash-out page", () => {
  it("random sequences keep every invariant, and reach second payments (the check is not vacuous)", async () => {
    const bad: string[] = [];
    let totalCalls = 0;
    let multi = 0;
    for (let seed = 1 + SEED0; seed <= SEED0 + SEEDS; seed++) {
      const r = await run(seed, 60);
      totalCalls += r.calls.length;
      if (r.calls.length > 1) multi++;
      if (r.violations.length) bad.push(`seed ${seed}: ${r.violations.join(" | ")}\n  calls: ${JSON.stringify(r.calls)}\n  trace: ${r.trace.join(", ")}`);
      unmock();
      vi.useFakeTimers();
    }
    expect(totalCalls).toBeGreaterThan(0);
    expect(multi).toBeGreaterThan(0);
    expect(cover.mayLand).toBeGreaterThan(0);
    expect(bad.join("\n")).toBe("");
  }, 600_000);
});
