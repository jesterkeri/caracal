// Adversary d5 (1, second trigger): the 24-hour pause is "now - at < 24 h" on the browser's clock (questions.ts
// readTries), where `at` is the clock when the third wrong answer was written. If the device clock was ahead at that
// moment (a wrong manual time, a bad network time sync) and is corrected afterwards, `at` is in the future and the
// pause lasts until `at` + 24 hours: months or years, not 24 hours. The Move sheet and the goal sheet's "Change them"
// both go by it and both say "Paused for 24 hours" / "after the 24-hour pause", with no way forward from Money.
//
// Promises: lib/money/questions.ts header, "Three wrong tries pause early withdrawals for 24 hours"; the task spec,
// "three wrong answers pause early withdrawals for 24 hours"; the paused card, "taking money out early is paused until
// tomorrow".
//
// Real: lib/money/questions (readTries, writeTries). Faked: an in-memory Storage and the clock passed in (`now`, the
// parameter readTries and writeTries already take).
import { describe, expect, it } from "vitest";
import { MAX_TRIES, readTries, writeTries } from "../src/lib/money/questions";

const HOUR = 3_600_000;
const W = "CWALLETD5CLOCKAHEADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const T0 = Date.UTC(2026, 10, 29, 12, 0, 0);

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe("adversary d5: the pause lasts 24 hours even when the clock was wrong when it began", () => {
  it("control: three wrong tries at T0 pause until T0 + 24 h, and not at T0 + 24 h", () => {
    const s = mem();
    writeTries(s, W, MAX_TRIES, T0);
    expect(readTries(s, W, T0 + HOUR).pausedUntil).toBe(T0 + 24 * HOUR);
    expect(readTries(s, W, T0 + 24 * HOUR).pausedUntil).toBeNull();
  });

  it("three wrong tries written while the clock was a year ahead are over within 24 hours of the clock being right again, not a year later", () => {
    const s = mem();
    const wrong = T0 + 365 * 24 * HOUR; // the device clock a year ahead when the third wrong answer was given
    writeTries(s, W, MAX_TRIES, wrong);
    // The clock is corrected: it is T0 again. The pause cannot run past 24 hours from now.
    const read = readTries(s, W, T0);
    expect(read.pausedUntil).not.toBeNull();
    expect(read.pausedUntil! - T0).toBeLessThanOrEqual(24 * HOUR);
  });
});
