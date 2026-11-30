// Codex invoices R10 #1, applied to payments and cancellations (adversary i41's suspicion): beginAttempt read a record it
// could not read (storage throwing) as no record, so with reads failing a moment and writes working it wrote a new attempt
// over one that may still land. It now refuses ("unreadable") and leaves the record as it is.
// Real: lib/invoices/attempt.ts and the repo's shared test Web Locks. Faked: localStorage (a Map whose reads can throw).
import { afterEach, describe, expect, it, vi } from "vitest";
import { beginAttempt, cancelSlot, paySlot, refusedText, type Slot } from "../src/lib/invoices/attempt";

afterEach(() => vi.unstubAllGlobals());

const SPLIT = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const REF = "00112233445566778899aabbccddeeff";

/** Storage whose first `failReads` reads throw. */
function storage(failReads: number) {
  const kept = new Map<string, string>();
  let failing = failReads;
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => {
        if (failing > 0) {
          failing--;
          throw new Error("SecurityError: storage is not available just now");
        }
        return kept.get(k) ?? null;
      },
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    },
  });
  return kept;
}

const slots: [string, () => Slot][] = [
  ["a payment", () => paySlot(SPLIT, REF)],
  ["a cancellation", () => cancelSlot(REF)],
];

describe("an attempt record that cannot be read is not 'no record'", () => {
  it.each(slots)("%s already recorded, reads throwing for a moment: nothing new is recorded and the old record stays", async (_n, slotOf) => {
    const kept = storage(0);
    const first = await beginAttempt(slotOf(), 5000);
    expect(first.ok).toBe(true);
    const snapshot = new Map(kept);
    // Reads now fail once (the check), then work again (the read-back), while writes keep working.
    const flaky = new Map(snapshot);
    let failing = 1;
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => {
          if (failing > 0) {
            failing--;
            throw new Error("SecurityError");
          }
          return flaky.get(k) ?? null;
        },
        setItem: (k: string, v: string) => void flaky.set(k, v),
        removeItem: (k: string) => void flaky.delete(k),
      },
    });
    const second = await beginAttempt(slotOf(), 6000);
    expect(second).toEqual({ ok: false, refused: "unreadable" });
    expect(flaky).toEqual(snapshot);
  });

  it("the refusal says nothing was sent and why", () => {
    expect(refusedText("unreadable", "payment")).toContain("nothing was sent");
    expect(refusedText("unreadable", "cancellation")).toContain("nothing was cancelled");
  });

  it.each(slots)("control: %s with reads working and a record there is held, not overwritten", async (_n, slotOf) => {
    storage(0);
    const first = await beginAttempt(slotOf(), 5000);
    expect(first.ok).toBe(true);
    const second = await beginAttempt(slotOf(), 6000);
    expect(second.ok).toBe(false);
    expect("held" in second && second.held.by).toBe(5000);
  });
});
