// Adversary i39. Goal 5 (a crash or a hold with no way forward from odd values in this browser's storage) and goal 3
// (records an earlier version left behind).
//
// Promise (src/lib/invoices/attempt.ts: "The attempt recorded in this slot, or null when none (or it cannot be read)",
// "a record an earlier version wrote is still read, as an attempt of its own"; src/lib/invoices/confirmed.ts:
// "a final record is never replaced by 'opened'", a damaged map reads as empty).
//
// Attacks: every storage value a person, an extension or an earlier build could leave under the pay record, the
// cancellation maps and the confirmed map. A damaged record must read as none (never throw) and be replaced by the
// next attempt; a valid one must hold. Result on daed135: no violation found (the attacks failed); kept as a regression
// check. Real: attempt.ts, confirmed.ts and the shared Web Locks stand-in. Faked: localStorage (a Map).
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function storage(kept: Map<string, string>) {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    },
  });
}

const SPLIT = "CSPLIT";
const REF = "ab";
const PAY_KEY = `caracal.payPending.${SPLIT}.${REF}`;
const CANCEL_KEY = "caracal.invoiceCancelPending";
const CONFIRMED_KEY = "caracal.invoiceConfirmed";

const NOT_LEDGERS = ["null", '"7"', "-5", "0", "1.5", "1e400", "4294967296", "9007199254740993", "[]", "{}", "true", "NaN", "{bad", "", '"1060"'];

describe("a damaged pay record", () => {
  it.each(NOT_LEDGERS)("reads as none and is replaced by the next payment: %j", async (raw) => {
    const kept = new Map<string, string>([[PAY_KEY, raw]]);
    storage(kept);
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    expect(g.attemptIn(slot)).toBeNull();
    const begun = await g.beginAttempt(slot, 2060);
    expect(begun.ok).toBe(true);
    expect(kept.get(PAY_KEY)).toBe("2060");
  });

  it("control: a valid ledger, even the largest, holds the invoice and names its attempt", async () => {
    const kept = new Map<string, string>([[PAY_KEY, "4294967295"]]);
    storage(kept);
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    expect(g.attemptIn(slot)).toEqual({ id: "legacy-4294967295", by: 4294967295 });
    const begun = await g.beginAttempt(slot, 2060);
    expect(begun).toMatchObject({ ok: false, held: { by: 4294967295 } });
  });

  it.each(["", "x".repeat(101), "7"])("an id of %j beside a valid ledger still holds, and the attempt can be ended", async (id) => {
    const kept = new Map<string, string>([
      [PAY_KEY, "1060"],
      [`${PAY_KEY}.id`, id],
    ]);
    storage(kept);
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.paySlot(SPLIT, REF);
    const held = g.attemptIn(slot);
    expect(held?.by).toBe(1060);
    expect(await g.endAttempt(slot, held!.id, undefined, held!.by)).toBe(true);
    expect(g.attemptIn(slot)).toBeNull();
    expect(kept.has(PAY_KEY)).toBe(false);
  });
});

describe("a damaged cancellation record", () => {
  const MAPS = ["null", "[]", '"x"', "5", "{bad", '{"ab":{}}', '{"ab":"1060"}', '{"ab":0}', '{"ab":-1}', '{"ab":1.5}', '{"ab":null}'];
  it.each(MAPS)("reads as none and is replaced by the next cancellation: %j", async (raw) => {
    const kept = new Map<string, string>([[CANCEL_KEY, raw]]);
    storage(kept);
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.cancelSlot(REF);
    expect(g.attemptIn(slot)).toBeNull();
    const begun = await g.beginAttempt(slot, 2060);
    expect(begun.ok).toBe(true);
    expect(JSON.parse(kept.get(CANCEL_KEY)!)).toEqual({ [REF]: 2060 });
  });

  it("a damaged ids map beside a valid ledger still holds, as an attempt of its own", async () => {
    const kept = new Map<string, string>([
      [CANCEL_KEY, '{"ab":1060}'],
      [`${CANCEL_KEY}.ids`, "[1,2]"],
    ]);
    storage(kept);
    const g = await import("../src/lib/invoices/attempt");
    expect(g.attemptIn(g.cancelSlot(REF))).toEqual({ id: "legacy-1060", by: 1060 });
  });

  it("a record for one invoice never disturbs another's in the shared map", async () => {
    const kept = new Map<string, string>([
      [CANCEL_KEY, '{"cd":1060}'],
      [`${CANCEL_KEY}.ids`, '{"cd":"keep-me"}'],
    ]);
    storage(kept);
    const g = await import("../src/lib/invoices/attempt");
    const slot = g.cancelSlot(REF);
    const begun = await g.beginAttempt(slot, 2060);
    if (!begun.ok) throw new Error("refused");
    expect(await g.endAttempt(slot, begun.attempt.id)).toBe(true);
    expect(JSON.parse(kept.get(CANCEL_KEY)!)).toEqual({ cd: 1060 });
    expect(JSON.parse(kept.get(`${CANCEL_KEY}.ids`)!)).toEqual({ cd: "keep-me" });
  });
});

describe("a damaged confirmed map", () => {
  it.each(["null", "[]", '"x"', "5", "{bad"])("reads as empty and is replaced by the next confirmation: %j", async (raw) => {
    const kept = new Map<string, string>([[CONFIRMED_KEY, raw]]);
    storage(kept);
    const c = await import("../src/lib/invoices/confirmed");
    expect(c.confirmedOf(REF)).toBeNull();
    expect(await c.updateConfirmed(REF, "cancelled")).toBe(true);
    expect(JSON.parse(kept.get(CONFIRMED_KEY)!)).toEqual({ [REF]: "cancelled" });
  });

  it("an unknown value is not a record, and a final one is never replaced by 'opened'", async () => {
    const kept = new Map<string, string>([[CONFIRMED_KEY, JSON.stringify({ [REF]: "banana", cd: "paid" })]]);
    storage(kept);
    const c = await import("../src/lib/invoices/confirmed");
    expect(c.confirmedOf(REF)).toBeNull();
    expect(c.confirmedOf("cd")).toBe("paid");
    expect(await c.updateConfirmed("cd", "opened")).toBe(true);
    expect(JSON.parse(kept.get(CONFIRMED_KEY)!).cd).toBe("paid");
  });
});
