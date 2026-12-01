// Promise (Tax answers kept between visits): "Every estimate the page shows must be from answers that this browser now holds
// as the person's latest, or with nothing restorable left, so a later visit can never restore and estimate from different,
// older answers." A second tab of the same browser saves newer answers while this tab's estimate is on its way. When the
// answer arrives, this tab must not show an estimate for answers the browser no longer holds as the latest: the next visit
// would restore the other tab's answers and estimate a different amount.
import { afterEach, describe, expect, it } from "vitest";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";
import { readTaxAnswers } from "../src/lib/tax/answers";

afterEach(cleanUp);

describe("adversary zk1: an estimate shown for answers another tab has since replaced", () => {
  it("does not show the estimate once this browser holds newer answers", async () => {
    const outcome = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    expect(outcome.status).toBe("ok");
    let release: (r: Response) => void = () => {};
    const { render, settle, ResultView } = await mountTaxPage(() => new Promise<Response>((r) => (release = r)));
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "600000" } });
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    // The other tab saves newer answers (rent 5000000) while the request is on its way.
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    ls.setItem(`caracal.taxAnswers.${WALLET}`, JSON.stringify({ taxYear: 2026, scope: "all", elsewhere: "", rent: "5000000" }));
    release(Response.json(outcome));
    await settle();
    expect(readTaxAnswers(ls, WALLET, 2026)).toMatchObject({ rent: "5000000" });
    expect(walk(render(), (e) => e.type === ResultView)).toHaveLength(0);
  });
});
