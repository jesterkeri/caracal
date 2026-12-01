// Adversary p10 (Tax, 32f34a4 against 651a990): the estimate's big total is not "one text run" any more. It is two flex items.
//
// Promise: docs/decisions.md 1 Dec, the row "Tax shows an estimate in the design's place": "Naira amounts stay one text run
// ("N1,234.50") with the design's two bars drawn on the N by CSS (.tx-n), so screen readers and copy read what they read before."
// 651a990 drew the total as one paragraph holding one text node, "N1,392,248.10".
//
// The port's Hero writes the whole part and the decimals as two sibling elements (<span class="tx-n">N1,392,248</span>
// <span class="dec">.10</span>) and bridge-tax.css makes their parent `.tx .tx-big` a flex container, so each is its own block-level
// flex item: innerText, copy and a screen reader's reading cursor get a boundary between "N1,392,248" and ".10".
//
// Real: ResultView for the repo's own pipeline answer on a constructed payment (the t1 harness encoder), rendered to static
// markup, and bridge-tax.css read from disk. The test passes once the amount is one run (no second element beside the whole part)
// or its parent is no longer a flex or grid container.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ResultView } from "../src/app/tax/result-view";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";

const css = readFileSync(resolve(__dirname, "../src/styles/design/bridge-tax.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of every rule whose selector list names `.tx-big` as its last compound, joined. */
const bigDecls = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .filter((m) => m[1]!.split(",").some((s) => /\.tx-big\s*$/.test(s.trim())))
  .map((m) => m[2]!)
  .join(";");

describe("adversary p10: the estimate's total is one text run, as the decision says", () => {
  it("control: the estimate's total reads the engine's total for a 1,000 USDC payment", async () => {
    const out = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    expect(out.status).toBe("ok");
    if (out.status !== "ok") return;
    const html = renderToStaticMarkup(ResultView({ outcome: out }));
    const big = /<p class="iv-big[^"]*">([\s\S]*?)<\/p>/.exec(html);
    expect(big).not.toBeNull();
    expect(big![1]!.replace(/<[^>]+>/g, "")).toBe(`N${out.estimate.totalTaxNgn.replace(/\B(?=(\d{3})+(?!\d)(?=\.|$))/g, ",")}`);
  });

  it("the whole part and the decimals are not two elements inside a flex or grid parent", async () => {
    const out = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    if (out.status !== "ok") throw new Error("expected an estimate");
    const html = renderToStaticMarkup(ResultView({ outcome: out }));
    const inner = /<p class="iv-big[^"]*">([\s\S]*?)<\/p>/.exec(html)![1]!;
    const items = [...inner.matchAll(/<span[^>]*>[^<]+<\/span>/g)].length;
    const container = /display:\s*(inline-)?(flex|grid)/.test(bigDecls);
    expect(items > 1 && container).toBe(false);
  });
});
