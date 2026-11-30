// Adversary i31. Goal 3 (an action offered or sent while an earlier action of the same kind may still land, across
// tabs, where storage reads and writes of another tab interleave with this one anywhere a lock does not cover, and a
// Web Lock is granted and let go in later tasks).
//
// Promise (src/lib/invoices/attempt.ts header: "It is begun under the invoice's Web Lock ... only when no record is
// there"; "a record is removed only by the attempt whose outcome is certain, or by a check that established that
// exact attempt can no longer land, under the same lock"; src/lib/invoices/confirmed.ts: "changed only under the map's
// own Web Lock", "'opened' never replaces 'cancelled'", a true return means "storage now keeps the change").
//
// Model check (seeded, so a failure replays): three simulated tabs share one localStorage and one Web Locks manager
// whose grants and releases each take one to two later tasks (the repo's setup-web-locks stand-in grants and releases
// within the same task). Limit, stated plainly: every critical section in attempt.ts and confirmed.ts is synchronous
// storage code, so in one JS process it cannot be interleaved even without a lock; a process-level race is out of
// reach of any single-process test, and this check only shows the protocol logic (ids, ledgers, shared maps) holds. Each tab runs random begin, settle (read the record
// unlocked, wait, then endAttempt with the id and ledger read) and end-own steps on the real attempt.ts slots, and
// random updateConfirmed calls on the real confirmed.ts map. The storage logs every write, and the checks are:
//   1. a record is never written over a live record (two live attempts for one invoice);
//   2. a record is removed only by an endAttempt in flight whose id (and ledger, for a settle) is the record's;
//   3. one invoice's cancellation record never disturbs another invoice's entry in the shared cancel maps;
//   4. an updateConfirmed that said true is still kept at the end, and a final record is never replaced by "opened".
// Result on 6891224: no violation found (the attacks failed); kept as a regression check.
//
// Real: attempt.ts, confirmed.ts. Faked: localStorage (a Map with a write log), Web Locks (asynchronous grants).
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

/** Web Locks as a browser grants them: the request is answered in a later task, and a lock is let go in a later one. */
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

type Intent = { ref: string; id: string; by?: number };

function install(rand: () => number) {
  const kept = new Map<string, string>();
  const violations: string[] = [];
  const intents: Intent[] = [];
  const logMap = (key: string, next: string | null) => {
    // The shared cancel maps: what each write removed or changed for each invoice.
    const prev = JSON.parse(kept.get(key) ?? "{}") as Record<string, unknown>;
    const now = (next === null ? {} : JSON.parse(next)) as Record<string, unknown>;
    for (const ref of Object.keys(prev)) {
      if (!(ref in now)) {
        // A removal: the id map is written second on remove and first on set, so match on the ref and the ledger map.
        if (key === "caracal.invoiceCancelPending") {
          const id = (JSON.parse(kept.get("caracal.invoiceCancelPending.ids") ?? "{}") as Record<string, string>)[ref];
          if (!intents.some((i) => i.ref === ref && i.id === id && (i.by === undefined || i.by === prev[ref]))) violations.push(`cancel record of ${ref} removed with no matching endAttempt in flight`);
        }
      } else if (now[ref] !== prev[ref] && key === "caracal.invoiceCancelPending") violations.push(`cancel record of ${ref} overwritten while live (${String(prev[ref])} -> ${String(now[ref])})`);
    }
  };
  const storage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (/^caracal\.payPending\.[^.]+\.[^.]+$/.test(k) && kept.has(k)) violations.push(`${k} written over a live record`);
      if (k.startsWith("caracal.invoiceCancelPending")) logMap(k, v);
      kept.set(k, v);
    },
    removeItem: (k: string) => {
      if (/^caracal\.payPending\.[^.]+\.[^.]+$/.test(k) && kept.has(k)) {
        const [, , split, ref] = k.split(".");
        const id = kept.get(`${k}.id`);
        const by = Number(kept.get(k));
        if (!intents.some((i) => i.ref === `${split}.${ref}` && i.id === id && (i.by === undefined || i.by === by))) violations.push(`${k} removed with no matching endAttempt in flight`);
      }
      kept.delete(k);
    },
  };
  vi.stubGlobal("window", { localStorage: storage });
  const locks = asyncLocks(rand);
  vi.stubGlobal("navigator", { locks });
  return { kept, violations, intents, locks };
}

const SEEDS = Array.from({ length: 40 }, (_, i) => 1000 + i);

describe("adversary i31: attempt records and the confirmed map under asynchronous Web Locks shared by three tabs", () => {
  it("control: one tab begins, a second is held, the settle by id and ledger removes it", async () => {
    const r = prng(1);
    const { locks, kept } = install(r);
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot("CSPLIT", "ab");
    const first = await g.beginAttempt(slot, 1060, locks);
    expect(first.ok).toBe(true);
    const second = await g.beginAttempt(slot, 1061, locks);
    expect(second.ok).toBe(false);
    if (!first.ok) throw new Error("refused");
    expect(await g.endAttempt(slot, first.attempt.id, locks, 1060)).toBe(true);
    expect(kept.has("caracal.payPending.CSPLIT.ab")).toBe(false);
  });

  async function runAttempts(seed: number): Promise<string[]> {
    vi.resetModules();
    const rand = prng(seed);
    const { violations, intents, locks } = install(rand);
    const g = await import("../src/lib/invoices/attempt");
    const slots = [g.paySlot("CSPLIT", "ab"), g.cancelSlot("01"), g.cancelSlot("02"), g.cancelSlot("03")];
    const refOf = (i: number) => (i === 0 ? "CSPLIT.ab" : ["", "01", "02", "03"][i]!);
    const tab = async () => {
      const mine: { i: number; id: string; by: number }[] = [];
      for (let n = 0; n < 30; n++) {
        const i = Math.floor(rand() * slots.length);
        const slot = slots[i]!;
        const op = rand();
        if (op < 0.4) {
          const by = 1000 + Math.floor(rand() * 4);
          const b = await g.beginAttempt(slot, by, locks);
          if (b.ok) mine.push({ i, id: b.attempt.id, by });
        } else if (op < 0.75) {
          const a = g.attemptIn(slot);
          if (!a) continue;
          await hop(rand);
          const intent: Intent = { ref: refOf(i), id: a.id, by: a.by };
          intents.push(intent);
          await g.endAttempt(slot, a.id, locks, a.by);
          intents.splice(intents.indexOf(intent), 1);
        } else if (mine.length > 0) {
          const m = mine.splice(Math.floor(rand() * mine.length), 1)[0]!;
          const intent: Intent = { ref: refOf(m.i), id: m.id };
          intents.push(intent);
          await g.endAttempt(slots[m.i]!, m.id, locks);
          intents.splice(intents.indexOf(intent), 1);
        }
        await hop(rand);
      }
    };
    await Promise.all([tab(), tab(), tab()]);
    return violations;
  }

  it("a payment record and a cancellation record are never written over, and are removed only by the attempt they name (40 seeds)", async () => {
    for (const seed of SEEDS) expect(await runAttempts(seed), `seed ${seed}`).toEqual([]);
  }, 120_000);

  it("an updateConfirmed that said true is kept, and a final record is never replaced by opened (40 seeds)", async () => {
    for (const seed of SEEDS) {
      vi.resetModules();
      const rand = prng(seed);
      const { kept } = install(rand);
      const c = await import("../src/lib/invoices/confirmed");
      const said: Record<string, string> = {};
      const tab = async (t: number) => {
        for (let n = 0; n < 12; n++) {
          const ref = `r${Math.floor(rand() * 6)}`;
          const kind = rand();
          if (kind < 0.35) {
            const ok = await c.updateConfirmed(ref, "cancelled");
            if (ok) said[ref] = "cancelled";
          } else if (kind < 0.6) {
            const ok = await c.updateConfirmed(c.payKey("CSPLIT", ref), "paid");
            if (ok) said[c.payKey("CSPLIT", ref)] = "paid";
          } else if (kind < 0.85) {
            await c.updateConfirmed(ref, "opened");
          } else await c.updateConfirmed(ref, null, "opened");
          await hop(rand);
        }
        void t;
      };
      await Promise.all([tab(0), tab(1), tab(2)]);
      const saved = JSON.parse(kept.get(c.CONFIRMED_KEY) ?? "{}") as Record<string, string>;
      for (const [k, v] of Object.entries(said)) expect(saved[k], `seed ${seed}: ${k} said ${v} then lost`).toBe(v);
    }
  }, 120_000);
});
