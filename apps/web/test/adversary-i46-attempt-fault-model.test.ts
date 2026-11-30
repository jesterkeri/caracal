// Adversary i46. Goal 3 (an action is offered or sent while an earlier action of the same kind may still land: across
// tabs, with storage that refuses or fails any individual read or write, and Web Locks granted in later tasks).
//
// Promise (src/lib/invoices/attempt.ts header: a record "is begun under the invoice's Web Lock ... only when no record
// is there"; "Storage that will not keep it ... sends nothing"; "a record is removed only by the attempt whose outcome is
// certain, or by a check that established that exact attempt can no longer land"; docs/decisions.md Codex invoices R10 #1
// and R11 #3: a read that fails is never taken as no record).
//
// Model check (seeded, so a failure replays). Three simulated tabs share one localStorage and one Web Locks manager whose
// grants and releases take later tasks (the repo's stand-in grants in the same task). Unlike adversary-i31's model, the
// storage here fails: each single read or write may throw, and a write may be dropped without an error. Each tab begins,
// ends its own attempt and settles the recorded one on the real attempt.ts slots (a payment slot and two cancellation
// slots, which share two map entries). The invariant: a begin that says ok is never answered while an attempt begun
// earlier on the same invoice has not been ended by its own tab or settled by a check, whatever failed.
//
// Result on 9606d29: no violation found (the attacks failed); kept as a regression check.
//
// Real: attempt.ts. Faked: localStorage (a Map with injected failures), Web Locks (asynchronous grants).
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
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

const hop = (rand: () => number) => new Promise<void>((r) => setTimeout(r, rand() < 0.5 ? 0 : 1));

/** Web Locks as a browser grants them: answered in a later task, let go in a later one. */
function asyncLocks(rand: () => number) {
  const held = new Set<string>();
  return {
    async request<T>(name: string, _o: { ifAvailable: true }, cb: (lock: unknown) => Promise<T>): Promise<T> {
      await hop(rand);
      if (held.has(name)) return cb(null);
      held.add(name);
      try {
        return await cb({ name, mode: "exclusive" });
      } finally {
        await hop(rand);
        held.delete(name);
      }
    },
  };
}

type Faults = { rate: number };

function install(rand: () => number, faults: Faults) {
  const kept = new Map<string, string>();
  const hit = () => rand() < faults.rate;
  const storage = {
    getItem: (k: string) => {
      if (hit()) throw new DOMException("read refused", "SecurityError");
      return kept.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (hit()) throw new DOMException("quota", "QuotaExceededError");
      if (hit()) return; // dropped without an error
      kept.set(k, v);
    },
    removeItem: (k: string) => {
      if (hit()) throw new DOMException("remove refused", "SecurityError");
      if (hit()) return;
      kept.delete(k);
    },
  };
  vi.stubGlobal("window", { localStorage: storage });
  const locks = asyncLocks(rand);
  vi.stubGlobal("navigator", { locks });
  return { kept, locks };
}

const SEEDS = Array.from({ length: 60 }, (_, i) => 4600 + i);

describe("adversary i46: payment and cancellation records under storage that fails, three tabs, asynchronous Web Locks", () => {
  it("control: without failures one tab begins, a second is held, and the settle by id and ledger removes the record", async () => {
    const { locks, kept } = install(prng(1), { rate: 0 });
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.cancelSlot("ab");
    const first = await g.beginAttempt(slot, 1060, locks);
    expect(first.ok).toBe(true);
    const second = await g.beginAttempt(slot, 1061, locks);
    expect(second.ok).toBe(false);
    if (!first.ok) throw new Error("refused");
    expect(await g.endAttempt(slot, first.attempt.id, locks, 1060)).toBe(true);
    expect(JSON.parse(kept.get("caracal.invoiceCancelPending") ?? "{}")).toEqual({});
  });

  async function run(seed: number, rate: number): Promise<string[]> {
    vi.resetModules();
    const rand = prng(seed);
    const faults: Faults = { rate: 0 };
    const { locks } = install(rand, faults);
    const g = await import("../src/lib/invoices/attempt");
    const slots = [g.paySlot("CSPLIT", "ab"), g.cancelSlot("01"), g.cancelSlot("02")];
    // Attempts a tab got "ok" for and has neither ended nor seen settled: still live, per invoice.
    const live: Set<string>[] = slots.map(() => new Set());
    const violations: string[] = [];
    faults.rate = rate;
    const tab = async () => {
      const mine: { i: number; id: string }[] = [];
      for (let n = 0; n < 30; n++) {
        const i = Math.floor(rand() * slots.length);
        const slot = slots[i]!;
        const op = rand();
        if (op < 0.45) {
          const by = 1000 + Math.floor(rand() * 4);
          const b = await g.beginAttempt(slot, by, locks);
          if (b.ok) {
            if (live[i]!.size > 0) violations.push(`slot ${i}: begin ok while ${[...live[i]!].join(",")} is live`);
            live[i]!.add(b.attempt.id);
            mine.push({ i, id: b.attempt.id });
          }
        } else if (op < 0.7) {
          // A check: read the record unlocked, wait, then settle exactly what was read.
          const a = g.attemptIn(slot);
          if (!a) continue;
          await hop(rand);
          // The settle claims a proof that the read attempt cannot land: only then is it no longer live.
          await g.endAttempt(slot, a.id, locks, a.by);
          live[i]!.delete(a.id);
        } else if (mine.length > 0) {
          const m = mine.splice(Math.floor(rand() * mine.length), 1)[0]!;
          await g.endAttempt(slots[m.i]!, m.id, locks);
          live[m.i]!.delete(m.id);
        }
        await hop(rand);
      }
    };
    await Promise.all([tab(), tab(), tab()]);
    return violations;
  }

  it("a begin is never answered ok while an earlier attempt is live, with no failures (60 seeds)", async () => {
    for (const seed of SEEDS) expect(await run(seed, 0), `seed ${seed}`).toEqual([]);
  }, 120_000);

  it("the same holds when each single storage read or write may fail or be dropped (60 seeds, 6 percent of calls)", async () => {
    for (const seed of SEEDS) expect(await run(seed, 0.06), `seed ${seed}`).toEqual([]);
  }, 120_000);

  it("an updateConfirmed that said true is still kept at the end, and a final record is never replaced by opened, under failing storage (60 seeds)", async () => {
    for (const seed of SEEDS) {
      vi.resetModules();
      const rand = prng(seed);
      const faults: Faults = { rate: 0.06 };
      const { kept } = install(rand, faults);
      const c = await import("../src/lib/invoices/confirmed");
      const said: Record<string, string> = {};
      const finals: Record<string, string> = {};
      const tab = async () => {
        for (let n = 0; n < 12; n++) {
          const ref = `r${Math.floor(rand() * 5)}`;
          const kind = rand();
          if (kind < 0.3) {
            if (finals[ref] === undefined && (await c.updateConfirmed(ref, "cancelled"))) said[ref] = "cancelled";
            finals[ref] ??= "cancelled";
          } else if (kind < 0.55) {
            const key = c.payKey("CSPLIT", ref);
            if (finals[key] === undefined && (await c.updateConfirmed(key, "paid"))) said[key] = "paid";
            finals[key] ??= "paid";
          } else if (kind < 0.85) {
            await c.updateConfirmed(ref, "opened");
          } else await c.updateConfirmed(ref, null, "opened");
          await hop(rand);
        }
      };
      await Promise.all([tab(), tab(), tab()]);
      faults.rate = 0;
      const saved = JSON.parse(kept.get(c.CONFIRMED_KEY) ?? "{}") as Record<string, string>;
      for (const [k, v] of Object.entries(said)) expect(saved[k], `seed ${seed}: ${k} said ${v} then lost or replaced`).toBe(v);
    }
  }, 120_000);
});
