// Codex release R5 (REVISE at 12b4159).
// #1: one read decides whether kept answers are absent, present or unreadable. After a refused removal, a verification
//     read that fails is never proof the older answers are gone, and the page's later comparison treats an unreadable
//     record as a reason not to show the estimate.
// #2: when Money's kept estimate cannot be removed, a payment's new answer is not applied: Tax and Money keep agreeing.
import { afterEach, describe, expect, it } from "vitest";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";

afterEach(cleanUp);

const OLD = { scope: "all" as const, elsewhere: "", rent: "600000" };
const says = (tree: unknown, text: string) =>
  walk(tree as never, (e) => ([] as unknown[]).concat(e.props?.children).some((c) => typeof c === "string" && c.includes(text))).length > 0;

describe("Codex release R5 #1: one read decides", () => {
  it("a refused write and removal, then a read that answers once and fails after, is not gone", () => {
    const m = new Map<string, string>();
    let broken = false;
    let reads = 0;
    const store = {
      getItem: (k: string) => {
        if (broken && ++reads > 1) throw new Error("read refused");
        return m.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (broken) throw new Error("write refused");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        if (broken) throw new Error("remove refused");
        m.delete(k);
      },
    };
    expect(writeTaxAnswers(store, "W", 2026, OLD)).toBe(true);
    broken = true;
    expect(writeTaxAnswers(store, "W", 2026, { scope: "all", elsewhere: "", rent: "0" })).toBe(false);
    broken = false;
    expect(readTaxAnswers(store, "W", 2026)).toEqual(OLD);
  });

  it("the page does not show an estimate when the kept answers cannot be read back as it arrives", async () => {
    const outcome = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    expect(outcome.status).toBe("ok");
    let release: (r: Response) => void = () => {};
    const { render, settle, ResultView } = await mountTaxPage(() => new Promise<Response>((r) => (release = r)));
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    (walk(render(), (e) => e.type === "input" && e.props.placeholder === "600000")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "600000" } });
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    const get = ls.getItem.bind(ls);
    ls.getItem = (k: string) => {
      if (k.startsWith("caracal.taxAnswers.")) throw new Error("SecurityError");
      return get(k);
    };
    release(Response.json(outcome));
    await settle();
    const tree = render();
    expect(walk(tree, (e) => e.type === ResultView)).toHaveLength(0);
    expect(says(tree, "would not read back your saved tax answers")).toBe(true);
  });
});

describe("Codex release R5 #2: a refused removal of Money's estimate", () => {
  it("leaves the payment's answer unchanged and Money's estimate as it was, with the reason shown", async () => {
    const SEEN = `caracal-tax-seen-v1:${WALLET}`;
    const kept = JSON.stringify({ totalKobo: "7083722", asOf: "2026-11-30T10:00:00Z", taxYear: 2026 });
    const p = { id: "p1", date: "2026-11-25", occurredAt: "2026-11-25T10:00:00Z", amount: "100", asset: "USDC", from: "GABC", invoiceRef: null };
    const { render, settle } = await mountTaxPage(async () => Response.json({ status: "refused", reasons: ["Say whether this payment is income."], payments: [p], disclaimer: "x" }), { [SEEN]: kept });
    const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage;
    (walk(render(), (e) => e.type === "input" && e.props.type === "radio")[0]!.props.onChange as () => void)();
    void (walk(render(), (e) => e.type === "button")[0]!.props.onClick as () => Promise<void>)();
    await settle();
    ls.setItem(SEEN, kept);
    const remove = ls.removeItem.bind(ls);
    ls.removeItem = (k: string) => {
      if (k === SEEN) throw new Error("SecurityError");
      remove(k);
    };
    const radios = () => walk(render(), (e) => e.type === "input" && e.props.name === "pay-p1");
    expect(radios().length).toBe(2);
    (radios()[0]!.props.onChange as () => void)();
    // Money still reads the earlier estimate, so the payment stays counted as it was when that estimate was made.
    expect(ls.getItem(SEEN)).toBe(kept);
    expect(radios().map((r) => r.props.checked)).toEqual([false, false]);
    expect(says(render(), "would not remove the tax estimate")).toBe(true);
  });
});
