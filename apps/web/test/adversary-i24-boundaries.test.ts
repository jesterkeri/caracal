// Adversary i24: boundaries of the attempt records (src/lib/invoices/attempt.ts) under a browser's real Web Locks
// timing and odd storage. Goal 3 (an action offered or sent while an earlier one of the same kind may still land,
// across tabs, with locks granted in later tasks, with odd or refused storage) and goal 5 (odd values in storage).
//
// Every test here PASSES: pass i24 found no defect. They are kept as regression tests. Real: attempt.ts. Faked: Web
// Locks (a model of the browser's: exclusive, granted from a later task, `ifAvailable` answers null while another
// holder has the name) and localStorage (a Map shared by every simulated tab).
import { describe, expect, it } from "vitest";
import { attemptIn, beginAttempt, cancelSlot, endAttempt, paySlot } from "../src/lib/invoices/attempt";
import type { Locks } from "../src/lib/auth/creation-lock";

const SPLIT = "CAQ6XR26TUJLHT7W2IRCYN3YRDI52FHV6D7FHJ47SH7FMWM5DKKEXV6M";
const REF = "0123456789abcdef0123456789abcdef";
const PAY_KEY = `caracal.payPending.${SPLIT}.${REF}`;
const CANCEL_KEY = "caracal.invoiceCancelPending";

/** A browser's Web Locks, shared by every tab of one test: the callback runs from a later task, the name is held until it settles. */
function browserLocks(delayMs = 0): Locks {
  const held = new Set<string>();
  return {
    request: <T>(name: string, _o: { ifAvailable: true }, cb: (lock: unknown) => Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        setTimeout(() => {
          if (held.has(name)) return void cb(null).then(resolve, reject);
          held.add(name);
          void cb({ name, mode: "exclusive" })
            .then(resolve, reject)
            .finally(() => held.delete(name));
        }, delayMs);
      }),
  };
}

function withStorage(kept: Map<string, string>) {
  const ls = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  (globalThis as { window?: unknown }).window = { localStorage: ls };
}

describe("two tabs begin a payment at once, locks granted in later tasks", () => {
  it("control: one tab alone begins and its record reads back as its own attempt", async () => {
    withStorage(new Map());
    const slot = paySlot(SPLIT, REF);
    const r = await beginAttempt(slot, 1060, browserLocks());
    expect(r.ok).toBe(true);
    expect(attemptIn(slot)?.by).toBe(1060);
  });
  it("exactly one of two simultaneous begins wins; the other is held or busy and writes nothing", async () => {
    withStorage(new Map());
    const slot = paySlot(SPLIT, REF);
    const locks = browserLocks(1);
    const [a, b] = await Promise.all([beginAttempt(slot, 1060, locks), beginAttempt(slot, 1061, locks)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const winner = a.ok ? a : b;
    if (!winner.ok) throw new Error("no winner");
    expect(attemptIn(slot)).toEqual(winner.attempt);
    // A third begin, once the lock is free again, is refused by the record, not by the lock.
    const c = await beginAttempt(slot, 1062, locks);
    expect(c.ok).toBe(false);
    expect("held" in c && c.held.id).toBe(winner.attempt.id);
  });
  it("two cancellations of different invoices begun at once both keep their record (the shared map is not overwritten)", async () => {
    withStorage(new Map());
    const locks = browserLocks(1);
    const [a, b] = await Promise.all([beginAttempt(cancelSlot("aa"), 1060, locks), beginAttempt(cancelSlot("bb"), 1061, locks)]);
    // The lock is held only inside the callback, which does not wait, so the two run one after the other here; a
    // second tab holding it would make one of them "busy". Either way no record may be lost.
    for (const [r, ref, by] of [[a, "aa", 1060], [b, "bb", 1061]] as const) {
      if (r.ok) expect(attemptIn(cancelSlot(ref))?.by).toBe(by);
      else expect("refused" in r && r.refused).toBe("busy");
    }
    expect(a.ok || b.ok).toBe(true);
  });
});

describe("a lock that is never free", () => {
  it("endAttempt gives up within a few seconds and leaves the record, so the hold stays rather than the record going", async () => {
    withStorage(new Map());
    const slot = paySlot(SPLIT, REF);
    const locks = browserLocks();
    const begun = await beginAttempt(slot, 1060, locks);
    if (!begun.ok) throw new Error("begin failed");
    const busy: Locks = { request: (_n, _o, cb) => cb(null) as never };
    const started = Date.now();
    expect(await endAttempt(slot, begun.attempt.id, busy)).toBe(false);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(attemptIn(slot)?.id).toBe(begun.attempt.id);
  });
});

describe("odd values in this browser's storage", () => {
  const odd = ["", "null", "0", "-5", "1e400", "4294967296", "\"1060\"", "[1060]", "{}", "NaN", "true", "1060.5", "{\"by\":1060}", "9".repeat(400), "\u0000"];
  it("a payment record that is not a ledger is no record, reads without throwing, and begin then writes its own", async () => {
    for (const raw of odd) {
      const kept = new Map([[PAY_KEY, raw]]);
      withStorage(kept);
      const slot = paySlot(SPLIT, REF);
      expect(attemptIn(slot), raw).toBeNull();
      const r = await beginAttempt(slot, 1060, browserLocks());
      expect(r.ok, raw).toBe(true);
      expect(attemptIn(slot)?.by, raw).toBe(1060);
    }
  });
  it("control: a stored ledger with no id is an attempt of its own, named by its ledger, and is held", async () => {
    withStorage(new Map([[PAY_KEY, "1060"]]));
    const slot = paySlot(SPLIT, REF);
    expect(attemptIn(slot)).toEqual({ id: "legacy-1060", by: 1060 });
    const r = await beginAttempt(slot, 1100, browserLocks());
    expect(r.ok).toBe(false);
    expect("held" in r && r.held.by).toBe(1060);
  });
  it("a cancellation record that is not an object of ledgers is no record, whatever its shape, and never throws", async () => {
    for (const raw of ["null", "[]", "[1060]", "\"x\"", "7", "{\"__proto__\":{\"x\":1}}", "{\"" + REF + "\":\"1060\"}", "{\"" + REF + "\":[1060]}", "{"]) {
      for (const ids of [undefined, "null", "[]", "{\"" + REF + "\":7}", "{\"" + REF + "\":\"" + "x".repeat(500) + "\"}"]) {
        const kept = new Map([[CANCEL_KEY, raw]]);
        if (ids !== undefined) kept.set(`${CANCEL_KEY}.ids`, ids);
        withStorage(kept);
        const slot = cancelSlot(REF);
        expect(attemptIn(slot), `${raw} ${ids}`).toBeNull();
        expect((await beginAttempt(slot, 1060, browserLocks())).ok, `${raw} ${ids}`).toBe(true);
      }
    }
  });
  it("storage that refuses removal keeps the record and endAttempt says so (the hold stays)", async () => {
    const kept = new Map<string, string>();
    withStorage(kept);
    const slot = paySlot(SPLIT, REF);
    const begun = await beginAttempt(slot, 1060, browserLocks());
    if (!begun.ok) throw new Error("begin failed");
    (globalThis as { window?: unknown }).window = {
      localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: () => { throw new Error("SecurityError"); } },
    };
    expect(await endAttempt(slot, begun.attempt.id, browserLocks())).toBe(false);
    expect(attemptIn(slot)?.id).toBe(begun.attempt.id);
  });
  it("storage that accepts a write and silently drops it is refused as 'storage', so nothing would be sent", async () => {
    (globalThis as { window?: unknown }).window = { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
    const r = await beginAttempt(paySlot(SPLIT, REF), 1060, browserLocks());
    expect(r).toEqual({ ok: false, refused: "storage" });
  });
});
