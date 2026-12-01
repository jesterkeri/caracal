// Codex review R1 of the 1:1 design port (de18b7e): two findings, both display.
// #1 A closed Money stack card clipped its body but left its controls in the tab order and the accessibility tree.
// #2 The Tax receipt read Income N0-ish, Relief -N120,000.00, Taxable income N0.00, which does not subtract; the relief that
//    income does not cover is now its own line, so the lines subtract to the engine's taxable income.
// Real: StackCard, ResultView and the tax engine (runTaxEstimate on a constructed chain, as the t1 harness builds it).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StackCard } from "../src/app/money/parts";
import { ResultView } from "../src/app/tax/result-view";
import { scaled } from "../src/lib/money/math";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";

const card = (open: string | null) =>
  renderToStaticMarkup(
    <StackCard id="bills" open={open} onToggle={() => {}} icon="i-home" name="Bills" sub="None yet" amt="N0.00">
      <button type="button">Add a bill</button>
    </StackCard>,
  );

describe("Codex design1to1 R1 #1: a closed Money card's body is out of reach", () => {
  it("closed: the body holding Add a bill is inert", () => {
    expect(card(null)).toMatch(/<div class="ms-body" id="msb-bills" inert="">/);
  });
  it("open: the same body is reachable", () => {
    const html = card("bills");
    expect(html).toContain('id="msb-bills"');
    expect(html).not.toMatch(/id="msb-bills" inert/);
  });
});

describe("Codex design1to1 R1 #2: when relief is more than income, the Tax receipt's lines still subtract", () => {
  it("shows the relief income does not cover, and Income - reliefs + not used = Taxable income", async () => {
    // 10 USDC of income (about N14,000) and N600,000 of rent: the rent relief is far more than the income.
    const out = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 100_000_000)])));
    expect(out.status).toBe("ok");
    if (out.status !== "ok") return;
    const e = out.estimate;
    const k = (s: string) => scaled(s, 2)!;
    const relief = e.reliefs.reduce((a, r) => a + k(r.amountNgn), BigInt(0));
    expect(relief > k(e.grossIncomeNgn)).toBe(true);
    expect(k(e.taxableIncomeNgn)).toBe(BigInt(0));
    const unused = relief - k(e.grossIncomeNgn);
    const html = renderToStaticMarkup(ResultView({ outcome: out }));
    const row = /<b>Relief not used<\/b>[\s\S]*?<span class="v" role="cell">\+<span class="tx-n">N([\d,]+\.\d\d)<\/span>/.exec(html);
    expect(row, "a Relief not used line with its amount").not.toBeNull();
    expect(k(row![1]!.replace(/,/g, ""))).toBe(unused);
    expect(k(e.grossIncomeNgn) - relief + unused).toBe(k(e.taxableIncomeNgn));
  });

  it("an estimate whose relief fits inside income has no such line", async () => {
    const out = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    expect(out.status).toBe("ok");
    expect(renderToStaticMarkup(ResultView({ outcome: out }))).not.toContain("Relief not used");
  });
});
