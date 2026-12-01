// Adversary ze2 (341600f): the Tax "Your details" card does not list the rent figure the person declared.
//
// Promise (brief, component 4): "it lists every figure the person declared that the estimate used (reliefs such as rent, and
// income declared elsewhere), and any total in its head matches its rows."
// result-view.tsx DetailsCard lists e.reliefs (the engine's rent RELIEF, 20% of the rent up to the cap) and
// e.declaredIncomeLines. The rent the person typed (annualRentNgn) is a figure they declared and the estimate used: it is
// the input of the relief. It is in neither row, and nowhere else in the result, so a person who gave N600,000 sees only
// "Rent relief N120,000" and cannot tell which rent was used.
//
// Real: ResultView over the repo's own pipeline (tax-classify-harness) on a constructed payment (adversary-t1-harness), with
// the person's rent and "income elsewhere" answers; every Card opened by stubbing useState. A fix may show the rent as its
// own row or inside the relief row; the assertion holds for either (the figure must be in the card body).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";

afterEach(() => {
  vi.doUnmock("react");
  vi.resetModules();
});

async function card(): Promise<{ body: string; all: string }> {
  const out = await runTaxEstimate(
    { wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "elsewhere", amountNgn: "2500000" } },
    deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])),
  );
  if (out.status !== "ok") throw new Error("expected an estimate");
  expect(out.estimate.reliefs[0]?.amountNgn).toBe("120000.00");
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return { ...actual, default: actual, useState: () => [true, () => {}] };
  });
  const mod = await import("../src/app/tax/result-view");
  const h = renderToStaticMarkup(mod.ResultView({ outcome: out }) as never);
  const sec = /<section class="ms-card[^"]*" data-open="true" aria-labelledby="tc-your-details-h">([\s\S]*?)<\/section>/.exec(h)?.[1];
  expect(sec, "Your details card").toBeTruthy();
  const text = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  return { body: text(/<div class="ms-body"[\s\S]*$/.exec(sec!)?.[0] ?? ""), all: text(h) };
}

describe("adversary ze2: Tax Your details card", () => {
  it("control: the income declared elsewhere is listed", async () => {
    expect((await card()).body).toMatch(/2,500,000/);
  });
  it("the rent the person declared is listed, not only the relief it earned", async () => {
    const { body, all } = await card();
    expect(body, `card holds: ${body}; rent 600,000 appears anywhere in the result: ${/600,000/.test(all)}`).toMatch(/600,000/);
  });
});
