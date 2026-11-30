// Adversary i47. Goals 2 and 3: a payer pays one invoice twice, or the page says "paid" or "it can no longer go through"
// when that is not so, across tabs, reloads, lagging nodes, lost answers and storage that fails.
//
// Promise (src/lib/invoices/attempt.ts header; pay-client.tsx PENDING_TEXT and checkAgain; docs/decisions.md Codex invoices
// R3 #1, R4, i27, i28, i34): a payment is sent only when no earlier payment from this browser may still land (its last
// ledger, payBy, is below the network's ledger, or its outcome is certain), and not once this browser has seen the invoice
// paid. The page says "paid" only when it is, and "can no longer" only when no payment from this browser landed.
//
// Model check (seeded, so a failure replays). Up to three tabs of the real pay page share one localStorage whose single
// reads and writes may throw or be dropped, and one Web Locks manager. The network is one ledger counter and an invoice
// that is paid when a payment lands; reads come from nodes up to two snapshots behind (status and ledger always from the
// same snapshot). A payment settles as done (it lands), unknown (it may land later, only up to its last ledger), not-sent
// or failed. Steps: press Pay or Check again in any tab, open a tab (a reload), settle or land a payment, move the network on.
//
// Real: pay-client.tsx, src/lib/invoices/*, the shared test Web Locks. Faked: React, the network, the kit, localStorage.
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { TOKENS } from "../src/lib/stellar/config";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const PAYER = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const AMOUNT = BigInt(1_500_000_000);
const PAY_KEYS = [`caracal.payPending.${SPLIT}.${REF}`, `caracal.payPending.${SPLIT}.${REF}.id`, "caracal.invoiceConfirmed"];
const stats = { sent: 0, overlapping: 0 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.doUnmock("@/lib/invoices/chain");
  vi.resetModules();
});

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type El = { props?: { children?: unknown; onClick?: () => unknown; disabled?: boolean } };
function texts(node: unknown, out: string[] = []): string {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (typeof node === "string" || typeof node === "number") out.push(String(node));
  else if (typeof node === "object" && node !== null) texts((node as El).props?.children, out);
  return out.join(" ").replace(/\s+/g, " ");
}
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
function enabledButton(node: unknown, text: string): El | null {
  let found: El | null = null;
  walk(node, (el) => {
    if (!found && typeof el.props?.onClick === "function" && el.props.disabled !== true && texts(el.props.children).includes(text)) found = el;
  });
  return found;
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Settle = { kind: "done"; hash: string } | { kind: "unknown"; message: string } | { kind: "not-sent"; message: string } | { kind: "failed"; message: string };
type Pay = { tab: number; payBy: number; state: "pending" | "done" | "unknown" | "not-sent" | "failed"; landed: boolean; settle: (o: Settle) => void };

function world(rand: () => number, faults: boolean) {
  const w = {
    ledger: 1000,
    paid: false,
    seenPaid: false,
    cancelled: false,
    seenCancelled: false,
    everPaid: false,
    snaps: [{ ledger: 1000, paid: false, cancelled: false }],
    pays: [] as Pay[],
    violations: [] as string[],
    log: [] as string[],
  };
  const snap = () => w.snaps.push({ ledger: w.ledger, paid: w.paid, cancelled: w.cancelled });
  /** A read from a node up to two snapshots behind. */
  const read = () => {
    const s = w.snaps[Math.max(0, w.snaps.length - 1 - Math.floor(rand() * 3))]!;
    if (s.paid) w.seenPaid = true;
    if (s.cancelled) w.seenCancelled = true;
    w.log.push(`read ledger ${s.ledger} ${s.paid ? "paid" : "open"} (now ${w.ledger})`);
    return s;
  };
  const advance = (n: number) => {
    w.ledger += n;
    w.log.push(`ledger -> ${w.ledger}`);
    snap();
  };
  /** An unknown payment lands only up to its last ledger; one that did not by then never will. */
  const land = (p: Pay) => {
    if (p.landed || w.ledger > p.payBy || w.paid || w.cancelled) return;
    p.landed = true;
    w.paid = true;
    w.everPaid = true;
    w.log.push(`payment of tab ${p.tab} (by ${p.payBy}) LANDS at ${w.ledger}`);
    snap();
  };
  const kept = new Map<string, string>();
  const fail = new Map<string, "get" | "set" | "drop">();
  const localStorage = {
    getItem: (k: string) => {
      if (faults && fail.get(k) === "get") {
        fail.delete(k);
        throw new Error("storage read refused");
      }
      return kept.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      const f = fail.get(k);
      if (faults && f === "set") {
        fail.delete(k);
        throw new Error("storage write refused");
      }
      if (faults && f === "drop") {
        fail.delete(k);
        return;
      }
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  };
  return { w, snap, read, advance, land, kept, fail, localStorage, rand };
}

async function tab(env: ReturnType<typeof world>, id: number) {
  const { w, read } = env;
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { localStorage: env.localStorage, location: { reload() {} } });
  const slots: unknown[] = [];
  let hook = 0;
  let mounted = false;
  let mod: { default: (p: { split: string; invoiceRef: string }) => unknown } | undefined = undefined;
  const view = { dom: null as unknown };
  const draw = () => {
    hook = 0;
    view.dom = mod!.default({ split: SPLIT, invoiceRef: REF });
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
  vi.doMock("@/lib/invoices/chain", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/invoices/chain")>("../src/lib/invoices/chain");
    const status = (s: { paid: boolean; cancelled: boolean }) => ({ amount: AMOUNT, status: s.paid ? ("paid" as const) : s.cancelled ? ("cancelled" as const) : ("open" as const) });
    return {
      ...actual,
      latestLedger: async () => w.ledger,
      readConfig: async () => ({ owner: WALLET, token: TOKENS.usdc }),
      readInvoice: async () => status(read()),
      readInvoiceAt: async () => {
        const s = read();
        return { invoice: status(s), ledger: s.ledger };
      },
      readUsdcBalance: async () => BigInt(10_000_000_000),
      findPaymentTx: async () => null,
      payInvoice: (_kit: unknown, _split: string, _from: string, _amount: bigint, _ref: string, payBy: number) => {
        stats.sent++;
        w.log.push(`tab ${id} SEND payBy ${payBy} at ${w.ledger}`);
        if (w.seenPaid) w.violations.push(`tab ${id} sent a payment after this browser had read the invoice paid`);
        if (w.seenCancelled) w.violations.push(`tab ${id} sent a payment after this browser had read the invoice cancelled`);
        for (const p of w.pays) {
          if (p.state === "pending" || p.state === "unknown") stats.overlapping++;
          if ((p.state === "pending" || p.state === "unknown") && p.payBy >= w.ledger) {
            w.violations.push(`tab ${id} sent a payment (network ${w.ledger}) while tab ${p.tab}'s (last ledger ${p.payBy}, ${p.state}) may still land`);
          }
        }
        return new Promise<Settle>((resolve) => {
          const p: Pay = {
            tab: id,
            payBy,
            state: "pending",
            landed: false,
            settle: (o) => {
              p.state = o.kind;
              w.log.push(`tab ${p.tab} payment (by ${p.payBy}) settles ${o.kind}`);
              if (o.kind === "done" && !w.paid && !w.cancelled) {
                p.landed = true;
                w.paid = true;
                w.everPaid = true;
                env.snap();
              }
              resolve(o);
            },
          };
          w.pays.push(p);
        });
      },
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({ events: {}, connectWallet: async () => ({ contractId: PAYER }) }) }));
  mod = await import("../src/app/pay/[split]/[ref]/pay-client");
  draw();
  const t = { id, view };
  for (let i = 0; i < 300 && !/USDC/.test(texts(view.dom)); i++) await sleep(5);
  return t;
}

async function run(seed: number, faults: boolean): Promise<string[]> {
  const rand = prng(seed);
  const env = world(rand, faults);
  const { w } = env;
  const tabs: Awaited<ReturnType<typeof tab>>[] = [];
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  const open = async () => {
    const t = await tab(env, tabs.length);
    tabs.push(t);
    const b = enabledButton(t.view.dom, "Use my existing wallet");
    if (b) await b.props!.onClick!();
    for (let i = 0; i < 100 && !/Paying from|This invoice is paid/.test(texts(t.view.dom)); i++) await sleep(5);
  };
  await open();
  let landedPrev = false;
  const seenClaims = new Map<number, boolean[]>();
  for (let step = 0; step < 45; step++) {
    const r = rand();
    if (r < 0.07 && tabs.length < 3) {
      await open();
    } else if (r < 0.4) {
      const t = pick(tabs);
      const b = enabledButton(t.view.dom, "Pay 150.00 USDC");
      if (b) (w.log.push(`tab ${t.id} presses Pay`), void b.props!.onClick!());
    } else if (r < 0.52) {
      const t = pick(tabs);
      const b = enabledButton(t.view.dom, "Check again");
      if (b) (w.log.push(`tab ${t.id} presses Check again`), void b.props!.onClick!());
    } else if (r < 0.68) {
      const pending = w.pays.filter((p) => p.state === "pending");
      if (pending.length > 0) {
        const p = pick(pending);
        const k = rand();
        // A payment cannot land after its last ledger, so a late answer can only be a lost one, or a failure.
        p.settle(k < 0.25 && w.ledger <= p.payBy && !w.paid && !w.cancelled ? { kind: "done", hash: "d".repeat(64) } : k < 0.65 ? { kind: "unknown", message: "lost" } : k < 0.85 ? { kind: "not-sent", message: "closed" } : { kind: "failed", message: "x" });
        if (p.state === "unknown" && rand() < 0.5) env.land(p);
      }
    } else if (r < 0.74) {
      const unknown = w.pays.filter((p) => p.state === "unknown" && !p.landed);
      if (unknown.length > 0) env.land(pick(unknown));
    } else if (r < 0.77 && rand() < 0.3) {
      if (!w.paid && !w.cancelled) {
        w.cancelled = true;
        w.log.push(`owner cancels at ${w.ledger}`);
        env.snap();
      }
    } else if (r < 0.9) {
      env.advance(1 + Math.floor(rand() * (rand() < 0.5 ? 12 : 70)));
    } else if (faults) {
      env.fail.set(pick(PAY_KEYS), pick(["get", "set", "drop"] as const));
    }
    await sleep(Math.floor(rand() * 10));
    // A claim is judged when it first appears: a message that was true when drawn stays on the page after a later
    // payment (another tab's, sent once the earlier one expired) lands.
    const landedBefore = landedPrev;
    landedPrev = w.pays.some((p) => p.landed);
    for (const t of tabs) {
      const text = texts(t.view.dom);
      const claims = [/no money moved: the person who sent this invoice cancelled it/, /did not go through, and it can no longer/];
      const now = claims.map((c) => c.test(text));
      const before = seenClaims.get(t.id) ?? [false, false];
      seenClaims.set(t.id, now);
      if (/This invoice is paid/.test(text) && !w.everPaid) w.violations.push(`tab ${t.id} says paid; the invoice never was`);
      if (now[0] && !before[0] && landedBefore) w.violations.push(`tab ${t.id} says cancelled with no money moved; a payment had landed`);
      if (now[1] && !before[1] && landedBefore) w.violations.push(`tab ${t.id} says an earlier payment can no longer go through; one had landed`);
    }
  }
  await sleep(40);
  return w.violations.length > 0 ? [...w.violations, ...w.log] : [];
}

describe("adversary i47: the pay page sends once and says what is true", () => {
  for (const faults of [false, true]) {
    it(`seeded runs over three tabs ${faults ? "with storage faults" : "without storage faults"}`, async () => {
      for (let seed = Number(process.env.SEED ?? 1); seed <= Number(process.env.SEED ?? 50); seed++) {
        const v = await run(seed + (faults ? 1000 : 0), faults);
        expect(v, `seed ${seed}`).toEqual([]);
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      }
    }, 300_000);
  }
  it("control: the model does send payments, some while an earlier one is unresolved", () => {
    console.log("payments sent", stats.sent, "sent with an earlier payment unresolved or unknown", stats.overlapping);
    expect(stats.sent).toBeGreaterThan(20);
  });
});
