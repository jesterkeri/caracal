// Adversary d38: the request limits' counter (WindowLimiter, lib/relay/policy.ts) against an independent model, under random
// keys, random time (with the clock sometimes stepping back) and a small key cap, so the cap's sweep and refusal paths run.
// The Shared Wi-Fi limits and d36 rows promise: a refusal records nothing for any key, a window ends after windowMs or when
// the clock steps back past its start, and a request is counted under each of its keys once. Real: WindowLimiter. Faked: nothing.
// Passes on 743176b (no defect found); kept as a regression guard for the counter.
import { describe, expect, it } from "vitest";
import { WindowLimiter } from "../src/lib/relay/policy";

describe("adversary d38: WindowLimiter.takeAll matches a reference model", () => {
  it("control: one key, one window", () => {
    const l = new WindowLimiter(2, 60_000);
    expect(l.takeAll(["a"], 0)).toBe(true);
    expect(l.takeAll(["a"], 1)).toBe(true);
    expect(l.takeAll(["a"], 2)).toBe(false);
    expect(l.takeAll(["a"], 60_000)).toBe(true);
  });

  it("agrees with the model over many random runs, including a full key cap and a clock that steps back", () => {
    for (let round = 0; round < 300; round++) {
      const limit = 1 + Math.floor(Math.random() * 4);
      const win = 10 + Math.floor(Math.random() * 50);
      const cap = 3 + Math.floor(Math.random() * 6);
      const l = new WindowLimiter(limit, win, cap);
      const model = new Map<string, { start: number; n: number }>();
      let now = 100;
      for (let step = 0; step < 200; step++) {
        now += Math.random() < 0.05 ? -Math.floor(Math.random() * 30) : Math.floor(Math.random() * 25);
        const keys = Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => `k${Math.floor(Math.random() * 8)}`);
        const got = l.takeAll(keys, now);
        const uniq = [...new Set(keys)];
        const fresh = (k: string) => {
          const h = model.get(k);
          return !h || now - h.start >= win || now < h.start;
        };
        let want = !uniq.some((k) => !fresh(k) && model.get(k)!.n >= limit);
        if (want) {
          const newKeys = uniq.filter((k) => fresh(k) && !model.has(k)).length;
          if (newKeys > 0 && model.size + newKeys > cap) {
            for (const [k, h] of [...model]) if (now - h.start >= win) model.delete(k);
            if (model.size + newKeys > cap) want = false;
          }
        }
        if (want) {
          for (const k of uniq) {
            if (fresh(k)) model.set(k, { start: now, n: 1 });
            else model.get(k)!.n += 1;
          }
        }
        expect(got, JSON.stringify({ round, step, keys, now })).toBe(want);
      }
    }
  });
});
