// Promise (Money's kept tax estimate): when the estimate kept for Money cannot be replaced or removed, the person is told
// and no newer estimate is shown. Here a new estimate for the same answers is worked out, this browser will neither
// store it nor remove the older one: Money still stands on the older total, so the Tax page must not show the newer
// one as if it were what Money uses.
import { afterEach, describe, expect, it } from "vitest";
import { WALLET } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";

afterEach(cleanUp);

const SEEN = `caracal-tax-seen-v1:${WALLET}`;
const ANSWERS = `caracal.taxAnswers.${WALLET}`;
const ok = (total: string) => ({
  status: "ok",
  estimate: { totalTaxNgn: total },
  context: { asOf: "2026-12-01T10:00:00Z", taxYear: 2026, coverage: { to: "2026-12-01T09:00:00Z" } },
});

describe("adversary zn1: the kept estimate cannot be replaced or removed", () => {
  it("does not show a newer estimate while Money still holds the older total, and says so", async () => {
    let total = "70000.00";
    const { render, settle, ResultView } = await mountTaxPage(async () => Response.json(ok(total)), {
      [ANSWERS]: JSON.stringify({ taxYear: 2026, scope: "all", elsewhere: "", rent: "600000" }),
    });
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    expect(JSON.parse(ls.getItem(SEEN) ?? "null")?.totalKobo, "control: the first estimate is kept").toBe("7000000");
    // Storage now refuses every write and removal of the kept estimate (not of the answers).
    const set = ls.setItem.bind(ls);
    ls.setItem = (k: string, v: string) => {
      if (k === SEEN) throw new Error("QuotaExceededError");
      set(k, v);
    };
    ls.removeItem = (k: string) => {
      if (k === SEEN) throw new Error("SecurityError");
    };
    total = "90000.00";
    const go = walk(render(), (e) => e.type === "button" && typeof e.props.onClick === "function").find((b) => String(b.props.className).includes("tx-go"));
    void (go!.props.onClick as () => Promise<void>)();
    await settle();
    const tree = render();
    const showsNew = walk(tree, (e) => e.type === ResultView).length > 0;
    const told = walk(tree, (e) => String(e.props.className ?? "").includes("msg-bad")).length > 0;
    const moneyStillOld = JSON.parse(ls.getItem(SEEN) ?? "null")?.totalKobo === "7000000";
    expect(moneyStillOld, "precondition: Money still holds the older total").toBe(true);
    expect(showsNew && !told, "a newer estimate is shown, and the person is not told Money still uses the older one").toBe(false);
  });
});
