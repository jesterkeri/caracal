// Promise (Tax answers kept between visits): "Every estimate the page shows, or keeps for the Money page, must be from
// answers that this browser holds as the person's latest when it is shown ... so a later visit can never restore and
// estimate from different answers." The person changes the rent and presses Estimate: the new answers are kept (a later
// visit restores them), but the service cannot answer. The estimate kept for Money from the OLD answers must not stand
// while the new answers are what a visit restores.
import { afterEach, describe, expect, it } from "vitest";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";
import { readTaxAnswers } from "../src/lib/tax/answers";

afterEach(cleanUp);

describe("adversary zl1: Money's kept estimate from older answers after newer answers are kept", () => {
  it("no estimate for the older answers stays kept for Money once the newer answers are the ones kept", async () => {
    const outcome = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    expect(outcome.status).toBe("ok");
    let calls = 0;
    const { render, settle } = await mountTaxPage(async () => {
      if (++calls === 1) return Response.json(outcome);
      throw new Error("network down");
    });
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "600000" } });
    await (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    expect(ls.getItem(`caracal-tax-seen-v1:${WALLET}`)).not.toBeNull();
    // New answers (rent 5000000), estimate fails at the network.
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "5000000" } });
    await (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    expect(readTaxAnswers(ls, WALLET, 2026)).toMatchObject({ rent: "5000000" });
    expect(ls.getItem(`caracal-tax-seen-v1:${WALLET}`)).toBeNull();
  });
});
