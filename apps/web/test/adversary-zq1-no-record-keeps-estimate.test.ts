// Adversary zq1 (against cf6f6ff): when this browser holds no answers record (null, not "unreadable"), the page treats the
// new answers as "unchanged" and does not remove Money's kept estimate. It then writes the new answers. If the service
// cannot answer, Money keeps an estimate made from answers the browser no longer holds (spec 3, spec 4).
// How the state arises: answers too long to keep whole are removed (writeTaxAnswers), yet their estimate is kept for Money.
import { afterEach, describe, expect, it } from "vitest";
import { WALLET } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";

afterEach(cleanUp);

const SEEN = `caracal-tax-seen-v1:${WALLET}`;
const ANS = `caracal.taxAnswers.${WALLET}`;
const kept = JSON.stringify({ totalKobo: "7083722", asOf: "2026-11-30T10:00:00Z", through: "2026-11-29T10:00:00Z", taxYear: 2026 });

describe("zq1: no kept answers record does not mean Money's estimate may stand on different answers", () => {
  it("Money's estimate does not outlive newly kept answers when the service cannot answer", async () => {
    const { render, settle } = await mountTaxPage(async () => {
      throw new Error("offline");
    }, { [SEEN]: kept });
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    expect(ls.getItem(ANS)).toBeNull();
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "900000" } });
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    const storedNow = JSON.parse(ls.getItem(ANS) ?? "null") as { rent?: string } | null;
    // The browser now restores rent 900000 next visit, so Money must not keep an estimate made from other answers.
    expect(storedNow?.rent).toBe("900000");
    expect(ls.getItem(SEEN)).toBeNull();
  });
});

describe("zq1 (reached in the page): answers too long to keep are estimated, then different answers meet an offline service", () => {
  it("Money's estimate made from the long answer does not outlive the newly kept short one", async () => {
    const { runTaxEstimate } = await import("./tax-classify-harness");
    const { chain, deps, payment } = await import("./adversary-t1-harness");
    const long = "0".repeat(34) + "2500000";
    const outcome = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "elsewhere", amountNgn: long } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    let online = true;
    const { render, settle } = await mountTaxPage(async () => {
      if (!online) throw new Error("offline");
      return Response.json(outcome);
    });
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[1]!.props.onChange as () => void)();
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "2500000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: long } });
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "600000" } });
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    // Not kept whole, so not kept; its estimate is kept for Money (what the page does today).
    expect(ls.getItem(ANS)).toBeNull();
    const first = ls.getItem(SEEN);
    // Now different, short answers, and the service cannot answer.
    online = false;
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "900000" } });
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    expect(JSON.parse(ls.getItem(ANS) ?? "null")?.rent).toBe("900000");
    expect(first).not.toBeNull();
    expect(ls.getItem(SEEN)).toBeNull();
  });
});
