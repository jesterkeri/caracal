// The Money page's library (src/lib/money, src/lib/split/prefill.ts): the exact arithmetic behind Safe to spend, the
// plans kept in this browser, the security questions, and the link that hands a move or a new split to /split.
// Real: every function under test. Faked: nothing but an in-memory Storage. The amounts are worked by hand below.
import { describe, expect, it } from "vitest";
import { goalDates, goalQuota, koboToUnits, monthsLeft, nextDue, safeToSpend, unitsToKobo, type Bill, type Goal, type Sub } from "../src/lib/money/math";
import { EMPTY_PLANS, readPlans, reshare, writePlans, type Plans } from "../src/lib/money/plans";
import { MAX_TRIES, answersMatch, makeQuestion, readTries, writeTries } from "../src/lib/money/questions";
import { prefillOf, splitMoveHref } from "../src/lib/split/prefill";

const B = (n: number) => BigInt(n);
const USDC = (n: number) => B(n) * B(10_000_000);
const W = "CWALLETMONEYLIBTESTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function mem(opts: { throwOnGet?: boolean } = {}) {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => {
      if (opts.throwOnGet) throw new Error("blocked");
      return m.get(k) ?? null;
    },
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("exact conversions", () => {
  it("1 USDC at 1530.25 is 153,025 kobo, and back", () => {
    expect(unitsToKobo(USDC(1), "1530.25")).toBe(B(153_025));
    expect(koboToUnits(B(153_025), "1530.25")).toBe(USDC(1));
  });
  it("rounds half up to the kobo, once, and refuses a rate it cannot read", () => {
    expect(unitsToKobo(B(1), "1530.25")).toBe(B(0));
    expect(unitsToKobo(USDC(1), "abc")).toBeNull();
    expect(unitsToKobo(USDC(1), "0")).toBeNull();
  });
});

describe("Safe to spend", () => {
  const rent: Bill = { id: "b1", name: "Rent", kobo: B(60_000_000), every: "year", due: "2027-01-01" }; // ₦600,000 a year
  const app: Sub = { id: "s1", name: "Figma", cur: "usd", amount: USDC(12), every: "month", renew: "2026-12-05" };
  const laptop: Goal = { id: "g1", name: "Laptop", target: USDC(60), by: "2027-05-31", share: 100 };

  it("is the Spend pot less this month's bills, subscriptions, what goals still need, and tax the Tax pot does not cover", () => {
    // Spend 100 USDC at ₦1,500 = ₦150,000. Rent ₦600,000 / 12 = ₦50,000. Figma $12 = ₦18,000.
    // Laptop: 60 USDC over 6 months = 10 a month, 4 already arrived this month: 6 USDC = ₦9,000.
    // Tax: estimate ₦50,000, pot 20 USDC = ₦30,000: ₦20,000. Held back ₦97,000, safe ₦53,000.
    // The pot holds the 4 that arrived this month (it read 0 until d11: 4 arrived and gone, which no longer counts).
    const r = safeToSpend({ spendUnits: USDC(100), goalPotUnits: USDC(4), taxPotUnits: USDC(20), goalThisMonthUnits: USDC(4), goals: [laptop], bills: [rent], subs: [app], taxEstimateKobo: B(5_000_000), rate: "1500", today: "2026-11-29" });
    expect(r).toEqual({
      spendKobo: B(15_000_000),
      billsKobo: B(5_000_000),
      subsKobo: B(1_800_000),
      goalGapUnits: USDC(6),
      goalGapKobo: B(900_000),
      taxPotKobo: B(3_000_000),
      taxGapKobo: B(2_000_000),
      heldKobo: B(9_700_000),
      safeKobo: B(5_300_000),
    });
  });

  it("never goes below zero, and is not worked out without a rate", () => {
    const r = safeToSpend({ spendUnits: USDC(1), goalPotUnits: B(0), taxPotUnits: B(0), goalThisMonthUnits: B(0), goals: [], bills: [rent], subs: [], taxEstimateKobo: B(0), rate: "1500", today: "2026-11-29" });
    expect(r?.safeKobo).toBe(B(0));
    expect(safeToSpend({ spendUnits: USDC(1), goalPotUnits: B(0), taxPotUnits: B(0), goalThisMonthUnits: B(0), goals: [], bills: [], subs: [], taxEstimateKobo: B(0), rate: "", today: "2026-11-29" })).toBeNull();
  });

  it("a goal shares the Goal pot by its share, and one already reached needs nothing more", () => {
    expect(goalQuota({ ...laptop, share: 50 }, USDC(60), "2026-11-29")).toBe(USDC(5)); // has 30 of 60, 6 months: 5 a month
    expect(goalQuota(laptop, USDC(80), "2026-11-29")).toBe(B(0));
  });
});

describe("dates", () => {
  it("months left counts whole months to the goal's month, at least one", () => {
    expect(monthsLeft("2026-11-29", "2027-05-31")).toBe(6);
    expect(monthsLeft("2026-11-29", "2026-11-30")).toBe(1);
  });
  it("the next due date steps by the period and keeps to the month's last day", () => {
    expect(nextDue("2026-11-29", "2026-01-31", 1)).toBe("2026-11-30"); // the 31st, in a 30-day month
    expect(nextDue("2026-12-01", "2026-01-31", 1)).toBe("2026-12-31");
    expect(nextDue("2026-11-29", "2026-08-31", 3)).toBe("2026-11-30");
    expect(nextDue("2026-12-01", "2026-08-31", 3)).toBe("2027-02-28");
  });
  it("Reach it by offers the next three half-year ends at least three months away", () => {
    expect(goalDates("2026-11-29")).toEqual(["2027-06-30", "2027-12-31", "2028-06-30"]);
    expect(goalDates("2026-04-10")).toEqual(["2026-12-31", "2027-06-30", "2027-12-31"]);
  });
});

describe("plans kept in this browser", () => {
  const plans: Plans = {
    goals: [
      { id: "g1", name: "Laptop", target: USDC(600), by: "2027-06-30", share: 60 },
      { id: "g2", name: "Rent fund", target: USDC(300), by: "2027-12-31", share: 40 },
    ],
    gi: 1,
    bills: [{ id: "b1", name: "Rent", kobo: B(60_000_000), every: "year", due: "2027-01-01" }],
    subs: [{ id: "s1", name: "Figma", cur: "usd", amount: USDC(12), every: "month", renew: "2026-12-05" }],
    sources: { GPAYER: { kind: "regular", okd: "2026-11" } },
  };

  it("are read back exactly as saved", () => {
    const s = mem();
    expect(writePlans(s, W, plans)).toBe(true);
    expect(readPlans(s, W)).toEqual({ ok: true, plans });
  });
  it("nothing saved reads as empty plans", () => {
    expect(readPlans(mem(), W)).toEqual({ ok: true, plans: EMPTY_PLANS });
  });
  it("a damaged record is refused whole, never half read", () => {
    const s = mem();
    writePlans(s, W, plans);
    const raw = JSON.parse(s.m.get(`caracal-money-v1:${W}`)!);
    s.m.set(`caracal-money-v1:${W}`, JSON.stringify({ ...raw, goals: [raw.goals[0], { ...raw.goals[1], share: 30 }] })); // shares 90
    expect(readPlans(s, W)).toEqual({ ok: false, reason: "unreadable" });
    s.m.set(`caracal-money-v1:${W}`, JSON.stringify({ ...raw, bills: [{ ...raw.bills[0], kobo: "-5" }] }));
    expect(readPlans(s, W)).toEqual({ ok: false, reason: "unreadable" });
    s.m.set(`caracal-money-v1:${W}`, "{not json");
    expect(readPlans(s, W)).toEqual({ ok: false, reason: "unreadable" });
  });
  it("storage the browser blocks is reported as blocked", () => {
    expect(readPlans(mem({ throwOnGet: true }), W)).toEqual({ ok: false, reason: "blocked" });
  });
  it("a new share for one goal keeps the others' proportions and the total at 100", () => {
    const g = (share: number, id: string): Goal => ({ id, name: id, target: USDC(1), by: "2027-06-30", share });
    expect(reshare([g(50, "a"), g(30, "b"), g(20, "c")], 0, 60).map((x) => x.share)).toEqual([60, 24, 16]);
    expect(reshare([g(70, "a")], 0, 40).map((x) => x.share)).toEqual([100]);
  });
});

describe("security questions", () => {
  it("match whatever the case and spacing, and never keep the answer itself", async () => {
    const q = await makeQuestion("Street you grew up on", "Adeola  Odeku");
    expect(JSON.stringify(q)).not.toMatch(/adeola/i);
    expect(await answersMatch([q], [" adeola odeku "])).toBe(true);
    expect(await answersMatch([q], ["Awolowo"])).toBe(false);
  });
  it("three wrong tries pause early withdrawals for 24 hours, then the count starts again", () => {
    const s = mem();
    const t0 = Date.parse("2026-11-29T10:00:00Z");
    writeTries(s, W, MAX_TRIES, t0);
    expect(readTries(s, W, t0 + 3_600_000)).toEqual({ tries: MAX_TRIES, pausedUntil: t0 + 86_400_000 });
    expect(readTries(s, W, t0 + 86_400_000)).toEqual({ tries: 0, pausedUntil: null });
  });
});

describe("the link to /split", () => {
  it("fills Change the split, or a move from Goal to Spend, only from well-formed values", () => {
    expect(prefillOf("?tax=10&goal=15")).toEqual({ newTax: "10", newGoal: "15" });
    expect(prefillOf(new URL(`https://x.test${splitMoveHref("12.5")}`).search)).toEqual({ moveFrom: "Goal", moveTo: "Spend", moveAmount: "12.5" });
    expect(prefillOf("?tax=abc&goal=15")).toEqual({});
    expect(prefillOf("?move=spend&amount=1")).toEqual({});
    expect(prefillOf("?move=goal&amount=-1")).toEqual({});
  });
});

describe("the last tax estimate kept in this browser", () => {
  it("is read only with the ISO time the Tax page writes; other date text is refused, never sliced", async () => {
    const { readTaxSeen, writeTaxSeen } = await import("../src/lib/money/plans");
    const s = mem();
    writeTaxSeen(s, W, { totalKobo: B(5_000_000), asOf: "2026-11-28T10:00:00.000Z", taxYear: 2026 });
    expect(readTaxSeen(s, W)).toEqual({ totalKobo: B(5_000_000), asOf: "2026-11-28T10:00:00.000Z", taxYear: 2026 });
    s.m.set(`caracal-tax-seen-v1:${W}`, JSON.stringify({ totalKobo: "5000000", asOf: "Nov 28, 2026", taxYear: 2026 }));
    expect(readTaxSeen(s, W)).toBeNull();
  });
});
