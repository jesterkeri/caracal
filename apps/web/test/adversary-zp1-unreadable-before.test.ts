// Adversary zp1 (against b424bdf): when the kept answers cannot be read as an estimate starts, the page takes them for "none"
// (readTaxAnswers maps "unreadable" to null), so it does not remove Money's kept estimate, then replaces the answers anyway.
// If the service then cannot answer, Money keeps an estimate made from answers the Tax page no longer has (spec 3).
import { afterEach, describe, expect, it } from "vitest";
import { WALLET } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";

afterEach(cleanUp);

const SEEN = `caracal-tax-seen-v1:${WALLET}`;
const ANS = `caracal.taxAnswers.${WALLET}`;
const kept = JSON.stringify({ totalKobo: "7083722", asOf: "2026-11-30T10:00:00Z", through: "2026-11-29T10:00:00Z", taxYear: 2026 });
const OLD = JSON.stringify({ taxYear: 2026, scope: "all", elsewhere: "", rent: "600000" });

describe("zp1: an unreadable older answers record is not proof there is nothing for Money's estimate to stand on", () => {
  it("Money's estimate does not outlive a change of answers when the old record read failed once", async () => {
    const { render, settle } = await mountTaxPage(async () => {
      throw new Error("offline");
    }, { [SEEN]: kept, [ANS]: OLD });
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    // The open-time estimate (same answers, service offline) changed nothing.
    expect(ls.getItem(SEEN)).toBe(kept);
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "900000" } });
    // One transient refused read of the answers record, as the estimate starts.
    const get = ls.getItem.bind(ls);
    let once = true;
    ls.getItem = (k: string) => {
      if (k === ANS && once) {
        once = false;
        throw new Error("SecurityError");
      }
      return get(k);
    };
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    const storedNow = JSON.parse(ls.getItem(ANS) ?? "null") as { rent?: string } | null;
    // The browser now restores rent 900000 next visit, so Money must not keep the estimate made from 600000.
    if (storedNow?.rent === "900000") expect(ls.getItem(SEEN)).toBeNull();
    else expect(storedNow?.rent).toBe("600000");
    expect(storedNow?.rent).toBeDefined();
  });
});
