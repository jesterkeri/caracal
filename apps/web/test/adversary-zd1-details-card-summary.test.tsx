// Adversary zd1 (d2e27ec): the Tax "Your details" card's summary line promises other income that its body does not hold.
//
// Promise (brief spec C): "every summary (counts of payments, rules, notes) matches what the card holds".
// result-view.tsx DetailsCard says sub = "Rent and other income" whenever the engine returned a declared (outside Caracal)
// income line, but its body lists only e.reliefs (the rent relief). The declared income is only in the Income card, so a
// person who opens "Your details" because its summary says "other income" finds none of it there.
//
// Real: ResultView over the repo's own pipeline (tax-classify-harness) on a constructed payment (t1 harness encoder), with
// the person's "income elsewhere" answer; every Card opened by stubbing useState. A fix may change the summary or add the
// income to the body: the assertion holds for either (if the summary names other income, the card holds its amount).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";

afterEach(() => {
  vi.doUnmock("react");
  vi.resetModules();
});

async function html(): Promise<string> {
  const out = await runTaxEstimate(
    { wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "elsewhere", amountNgn: "2500000" } },
    deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])),
  );
  if (out.status !== "ok") throw new Error("expected an estimate");
  expect(out.estimate.declaredIncomeLines.length).toBe(1);
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return { ...actual, default: actual, useState: () => [true, () => {}] };
  });
  const mod = await import("../src/app/tax/result-view");
  return renderToStaticMarkup(mod.ResultView({ outcome: out }) as never);
}

const text = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("adversary zd1: Tax Your details card", () => {
  it("if its summary names other income, its body holds that income", async () => {
    const h = await html();
    const card = /<section class="ms-card[^"]*" data-open="true" aria-labelledby="tc-your-details-h">([\s\S]*?)<\/section>/.exec(h)?.[1];
    expect(card, "Your details card").toBeTruthy();
    const sub = /class="ms-sub">([^<]*)</.exec(card!)?.[1] ?? "";
    const body = text(/<div class="ms-body"[\s\S]*$/.exec(card!)?.[0] ?? "");
    if (/other income/i.test(sub)) expect(body, `summary "${sub}" but the body holds: ${body}`).toMatch(/2,500,000/);
  });
});
