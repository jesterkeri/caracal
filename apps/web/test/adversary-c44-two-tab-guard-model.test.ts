// Adversary c44: a model check of the send guard across TWO tabs sharing one localStorage and one set of Web Locks.
//
// Spec: src/lib/anchor/send-guard.ts header and docs/decisions.md cash-out rows (Codex cash-out R1 to R3, split R4 to R7).
// Goals: (1) a payment begins (is let to ask for the passkey) while an earlier one, of either tab, may still land;
// (2) a payment begins with a balance on screen that predates an earlier payment that landed.
//
// Method: seeded random sequences of what two tabs do through the guard's own API, in the order the page uses it
// (acquireSend, submit, noteHash, finish, passLedger, anchorReceived), while the network's ledger advances, an RPC
// reads lag, kit answers come late or never, a tab dies mid-payment, and a page's own 5 minute limit calls a still
// pending payment unknown. Each tab has its own copy of the module (as a tab has), the storage and the locks are shared.
// Invariants, after every action:
//   A. a payment that begins sees no earlier payment of unknown outcome (not confirmed, not proven unsent) whose
//      closeBy has not been passed by the network's true ledger;
//   B. a payment that begins is given a balance on screen read at a ledger that includes every earlier payment that
//      landed (the ledger it landed in);
//   C. readPastBy(wallet) is never below the ledger any landed payment landed in, less one.
//
// Real: src/lib/anchor/send-guard.ts. Faked: the kit (answers the model gives), localStorage, Web Locks, the ledger.
// Result: no violation in 4300 seeds (120 actions each). Kept as a regression check. Run more with SEEDS=3000 SEED0=0.
import { afterEach, describe, expect, it, vi } from "vitest";

const WALLET = "CCASHOUTC44WALLETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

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

type Guard = {
  closeBy: number;
  submit(kit: unknown, tx: unknown): Promise<unknown>;
  noteHash(h: string): void;
  finish(k: "sent" | "not-sent" | "unknown"): void;
};
type Mod = {
  acquireSend(w: string, a: string, ledger: number, locks: unknown, shownAt?: number | null): Promise<{ ok: true; guard: Guard } | { ok: false }>;
  passLedger(w: string, ledger: number): Promise<void>;
  anchorReceived(w: string, a: string, locks: unknown): Promise<void>;
  readPastBy(w: string): number | null;
  sendHold(w: string, ledger: number | null): { held: boolean };
};

type Pay = {
  id: number;
  tab: number;
  anchorId: string;
  guard: Guard;
  closeBy: number;
  signedAt: number | null;
  lands: boolean;
  landLedger: number;
  /** The page has called a certain finish ("sent" or "not-sent") on a guard that still held the lock. */
  certain: boolean;
  pageDone: boolean;
  dead: boolean;
  answer: ((r: unknown) => void) | null;
  mode: "ok" | "okNoLedger" | "unknownErr" | "hang";
};

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

const cover = { begun: 0, secondAfterUnknown: 0, refused: 0, anchorReceived: 0, died: 0 };

async function run(seed: number, steps: number): Promise<string[]> {
  const rnd = prng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const violations: string[] = [];
  const kept = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  });
  const held = new Map<string, number>();
  let token = 0;
  const owner = new Map<number, number>();
  const locksFor = (tab: number) => ({
    async request(name: string, _o: unknown, cb: (l: unknown) => Promise<unknown>) {
      void _o;
      if (held.has(name)) return cb(null);
      const mine = ++token;
      held.set(name, mine);
      owner.set(mine, tab);
      try {
        return await cb({ name, mode: "exclusive" });
      } finally {
        if (held.get(name) === mine) held.delete(name);
      }
    },
  });
  const mods: Mod[] = [];
  const locks = [locksFor(0), locksFor(1)];
  for (let t = 0; t < 2; t++) {
    vi.resetModules();
    mods.push((await import("../src/lib/anchor/send-guard")) as unknown as Mod);
  }
  let L = 1000;
  const lagged = () => Math.max(1, L - pick([0, 0, 0, 1, 3]));
  const pays: Pay[] = [];
  const balanceAt: (number | null)[] = [null, null];
  const alive = [true, true];
  let nextId = 1;
  let withdrawal = 0;

  const kitFor = (p: Pay) => ({
    signAndSubmit: () =>
      new Promise((resolve) => {
        p.answer = resolve;
      }),
  });
  const tx = { needsNonInvokerSigningBy: () => [WALLET] };

  const deliver = (p: Pay) => {
    if (!p.answer) return;
    const a = p.answer;
    p.answer = null;
    if (p.mode === "ok") a({ success: true, hash: "ab".repeat(32), ledger: p.landLedger });
    else if (p.mode === "okNoLedger") a({ success: true, hash: "ab".repeat(32) });
    else if (p.mode === "unknownErr") a({ success: false, error: { code: 5003, message: "The fee relayer did not answer. Check your activity before trying again." } });
  };

  /** What the page does with a kit answer: sendToAnchor's mapping, then noteHash and finish. */
  const pageHandles = async (p: Pay, result: Promise<unknown>) => {
    let kind: "sent" | "unknown" | "not-sent";
    let hash: string | undefined;
    try {
      const r = (await result) as { success: boolean; hash?: string; error?: { code: number } };
      if (r.success) {
        kind = "sent";
        hash = r.hash;
      } else if (r.error?.code === 5001) kind = "not-sent";
      else kind = "unknown";
    } catch {
      kind = "unknown";
    }
    if (p.pageDone || p.dead) return;
    p.pageDone = true;
    if (hash) p.guard.noteHash(hash);
    p.guard.finish(kind);
    if (kind === "not-sent") p.certain = true;
    else if (kind === "sent") p.certain = true;
  };

  const check = (where: string) => {
    for (const q of pays) {
      if (q.signedAt !== null && q.lands && q.landLedger <= L) {
        const need = q.landLedger - 1;
        const have = mods[0]!.readPastBy(WALLET);
        // Only once the payment is something the shared state can know: its record is there or a read-after ledger kept.
        if (have === null || have < need) violations.push(`${where}: payment ${q.id} landed in ${q.landLedger} but readPastBy is ${String(have)}`);
      }
    }
  };

  for (let i = 0; i < steps && violations.length === 0; i++) {
    const a = Math.floor(rnd() * 14);
    const t = rnd() < 0.5 ? 0 : 1;
    const name = `step ${i} action ${a} tab ${t} ledger ${L}`;
    try {
      if (a <= 1) {
        // advance the network, deliver due kit answers
        L += pick([1, 1, 2, 4, 9, 20]);
        for (const p of pays) if (p.signedAt !== null && p.answer && p.landLedger <= L && rnd() < 0.5) deliver(p);
      } else if (a === 2 || a === 3) {
        // a tab reads a balance (as of a ledger it may lag)
        if (alive[t]) balanceAt[t] = lagged();
      } else if (a === 4 || a === 5) {
        // a tab begins a payment
        if (!alive[t]) continue;
        const ledger = lagged();
        const shown = rnd() < 0.15 ? null : balanceAt[t];
        // the page's own pre-check: refuse early when the balance on screen is not past what the page knows
        const r = await mods[t]!.acquireSend(WALLET, `w${++withdrawal}`, ledger, locks[t], shown);
        if (!r.ok) cover.refused++;
        if (r.ok) {
          cover.begun++;
          if (pays.some((q) => q.pageDone && !q.certain && q.closeBy < L)) cover.secondAfterUnknown++;
          // A: no earlier payment of unknown outcome may still be able to land
          for (const q of pays) {
            const mayStillSign = !q.dead && !q.pageDone && q.signedAt === null;
            if (!q.certain && L <= q.closeBy && (q.signedAt !== null || mayStillSign)) {
              violations.push(`${name}: a payment began while payment ${q.id} (tab ${q.tab}${q.dead ? ", died" : ""}) may still land (true ledger ${L} <= its closeBy ${q.closeBy})`);
            }
          }
          // B: the balance on screen includes every payment that landed
          for (const q of pays) {
            if (q.signedAt !== null && q.lands && q.landLedger <= L && !(shown !== null && shown >= q.landLedger)) {
              violations.push(`${name}: a payment began on a balance read at ${String(shown)}, but payment ${q.id} landed in ${q.landLedger}`);
            }
          }
          const mode = pick<Pay["mode"]>(["ok", "ok", "okNoLedger", "unknownErr", "hang"]);
          pays.push({
            id: nextId++,
            tab: t,
            anchorId: `w${withdrawal}`,
            guard: r.guard,
            closeBy: r.guard.closeBy,
            signedAt: null,
            lands: mode === "ok" || mode === "okNoLedger" || rnd() < 0.5,
            landLedger: 0,
            certain: false,
            pageDone: false,
            dead: false,
            answer: null,
            mode,
          });
        }
      } else if (a === 6 || a === 7) {
        // a tab's page asks for the passkey and submits: only for a payment of its own still preparing
        const p = pays.find((x) => x.tab === t && x.signedAt === null && !x.pageDone && !x.dead);
        if (p && alive[t]) {
          if (L > p.closeBy) {
            // the signature would be refused (expired): the kit fails before sending
            p.signedAt = L;
            p.lands = false;
            const res = p.guard.submit({ signAndSubmit: () => Promise.resolve({ success: false, error: { code: 5001, message: "expired" } }) }, tx);
            void pageHandles(p, res);
          } else {
            p.signedAt = L;
            p.landLedger = L + Math.floor(rnd() * (p.closeBy - L + 1));
            const result = p.guard.submit(kitFor(p), tx);
            void pageHandles(p, result);
          }
        }
      } else if (a === 8) {
        // the page gives up on a payment before it asked for the passkey (stillCurrent refused): proven not sent
        const p = pays.find((x) => x.tab === t && x.signedAt === null && !x.pageDone && !x.dead);
        if (p && alive[t]) {
          p.pageDone = true;
          p.guard.finish("not-sent");
          p.certain = true;
          p.lands = false;
        }
      } else if (a === 9) {
        // the page's 5 minute limit: a payment still pending is unknown
        const p = pays.find((x) => x.tab === t && x.signedAt !== null && !x.pageDone && !x.dead);
        if (p && alive[t]) {
          p.pageDone = true;
          p.guard.finish("unknown");
        }
      } else if (a === 10) {
        // the ledger poll of a tab
        if (alive[t]) await mods[t]!.passLedger(WALLET, lagged());
      } else if (a === 11) {
        // the anchor reports a payment that landed completed: the tab's page tells the guard
        const p = pays.find((x) => x.signedAt !== null && x.lands && x.landLedger <= L && rnd() < 0.5);
        if (p && alive[t]) {
          cover.anchorReceived++;
          await mods[t]!.anchorReceived(WALLET, p.anchorId, locks[t]);
        }
      } else if (a === 12) {
        // a tab dies: its locks are let go, its pages never answer again; payments in flight go on
        if (alive[t] && rnd() < 0.3) {
          cover.died++;
          alive[t] = false;
          for (const [name, tk] of [...held]) if (owner.get(tk) === t) held.delete(name);
          for (const p of pays) if (p.tab === t) p.dead = true;
          // a new tab takes its place with a fresh copy of the module and no balance on screen
          vi.resetModules();
          mods[t] = (await import("../src/lib/anchor/send-guard")) as unknown as Mod;
          alive[t] = true;
          balanceAt[t] = null;
        }
      } else {
        // a delivery of a pending answer
        const p = pays.find((x) => x.answer && x.landLedger <= L);
        if (p) deliver(p);
      }
    } catch (e) {
      violations.push(`${name}: threw ${String(e)}`);
    }
    await flush();
    check(`after ${name}`);
  }
  return violations;
}

describe("adversary c44: two tabs' send guard keeps its invariants", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("random sequences of two tabs never begin a payment while an earlier one may land, nor on a balance that predates one that landed", async () => {
    const seeds = Number(process.env.SEEDS ?? 300);
    const seed0 = Number(process.env.SEED0 ?? 0);
    for (let s = seed0; s < seed0 + seeds; s++) {
      const v = await run(s, 120);
      expect(v, `seed ${s}`).toEqual([]);
    }
    // the check is not vacuous: payments began, some after an unknown one had passed its closeBy, some were refused
    expect(cover.begun).toBeGreaterThan(seeds);
    expect(cover.secondAfterUnknown).toBeGreaterThan(0);
    expect(cover.refused).toBeGreaterThan(0);
  }, 600_000);

  it("control: a second tab is refused while the first holds its payment, and may begin once the network is past its closeBy and the balance was read past it", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
    });
    const held = new Set<string>();
    const locks = {
      async request(name: string, _o: unknown, cb: (l: unknown) => Promise<unknown>) {
        void _o;
        if (held.has(name)) return cb(null);
        held.add(name);
        try {
          return await cb({ name });
        } finally {
          held.delete(name);
        }
      },
    };
    vi.resetModules();
    const a = (await import("../src/lib/anchor/send-guard")) as unknown as Mod;
    vi.resetModules();
    const b = (await import("../src/lib/anchor/send-guard")) as unknown as Mod;
    const first = await a.acquireSend(WALLET, "first", 1000, locks, null);
    expect(first.ok).toBe(true);
    const refused = await b.acquireSend(WALLET, "second", 1005, locks, null);
    expect(refused.ok).toBe(false);
    if (first.ok) first.guard.finish("unknown");
    await flush();
    await a.passLedger(WALLET, 1019);
    // the network is past closeBy (1018) but the balance on screen was read at 1010: refused
    expect((await b.acquireSend(WALLET, "second", 1019, locks, 1010)).ok).toBe(false);
    // read at 1019, past closeBy: begins
    expect((await b.acquireSend(WALLET, "second", 1019, locks, 1019)).ok).toBe(true);
  });
});
