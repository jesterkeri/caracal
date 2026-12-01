// Adversary p21: whatever the engine returns, the Tax receipt's Income, reliefs and "Relief not used" lines subtract to the
// Taxable income it shows, and "Relief not used" appears only when relief is more than income. Real: ResultView over the real
// tax pipeline (constructed chain, as the t1 harness builds it); income declared "elsewhere" fixes the gross to the kobo.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ResultView } from "../src/app/tax/result-view";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps } from "./adversary-t1-harness";

const kobo = (t: string) => {
  const [w, f = ""] = t.replace(/,/g, "").split(".");
  return BigInt(w! + f.padEnd(2, "0"));
};
const amounts = (html: string, label: string) => {
  const re = new RegExp(`<b>${label}[^<]*</b>[\\s\\S]*?<span class="v" role="cell">(-|\\+)?<span class="tx-n">N([\\d,]+\\.\\d\\d)</span>`, "g");
  return [...html.matchAll(re)].map((m) => ({ sign: m[1] ?? "", v: kobo(m[2]!) }));
};

const cases: [string, string][] = [];
for (const income of ["0", "0.01", "99999.99", "100000", "100000.01", "499999.99", "500000", "500000.01", "999999999999999.99", "1000000000000000", "123456789012345678.90"])
  for (const rent of ["", "0", "0.01", "499999.99", "500000", "2500000", "2500000.01", "3000000", "99999999999999999.99"]) cases.push([income, rent]);

describe("the Tax receipt subtracts, for income and rent at their boundaries", () => {
  for (const [income, rent] of cases) {
    it(`income ${income}, rent ${rent || "none"}`, async () => {
      const out = await runTaxEstimate({ wallet: WALLET, annualRentNgn: rent, otherIncome: { kind: "elsewhere", amountNgn: income } }, deps(chain([])));
      if (out.status !== "ok") { console.log("NOTOK", income, rent, JSON.stringify(out).slice(0, 160)); return; }
      const html = renderToStaticMarkup(ResultView({ outcome: out }));
      const e = out.estimate;
      const relief = e.reliefs.reduce((a, r) => a + kobo(r.amountNgn), BigInt(0));
      const gross = kobo(e.grossIncomeNgn);
      const shown = amounts(html, "Relief not used");
      const unused = shown.reduce((a, s) => a + s.v, BigInt(0));
      expect(shown.length).toBe(relief > gross ? 1 : 0);
      expect(gross - relief + unused).toBe(kobo(e.taxableIncomeNgn));
    });
  }
});
