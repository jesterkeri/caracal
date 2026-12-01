// Joshua, 1 Dec: "i just estimated the tax and i get this again meaning it keeps asking without saving anything".
// The Tax page keeps this year's answers per wallet in this browser and, on opening, runs the estimate from them
// and folds the questions behind "Change your answers".
import { afterEach, describe, expect, it } from "vitest";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage, walk } from "./adversary-t2-page-harness";
import { lagosToday } from "../src/lib/money/derive";

afterEach(cleanUp);

const mem = () => {
  const m = new Map<string, string>();
  // removeItem added with Codex release R2 #1 (writeTaxAnswers removes a record it cannot replace), as localStorage has.
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe("kept tax answers", () => {
  it("round-trips per wallet and per tax year, and drops a damaged or last-year record", () => {
    const s = mem();
    writeTaxAnswers(s, "W1", 2026, { scope: "elsewhere", elsewhere: "2500000", rent: "600000" });
    expect(readTaxAnswers(s, "W1", 2026)).toEqual({ scope: "elsewhere", elsewhere: "2500000", rent: "600000" });
    expect(readTaxAnswers(s, "W2", 2026)).toBeNull();
    expect(readTaxAnswers(s, "W1", 2027)).toBeNull();
    s.m.set("caracal.taxAnswers.W1", "{not json");
    expect(readTaxAnswers(s, "W1", 2026)).toBeNull();
    s.m.set("caracal.taxAnswers.W1", JSON.stringify({ taxYear: 2026, scope: "maybe", rent: "1" }));
    expect(readTaxAnswers(s, "W1", 2026)).toBeNull();
    writeTaxAnswers(s, "W1", 2026, { scope: "all", elsewhere: "999", rent: "" });
    expect(readTaxAnswers(s, "W1", 2026)).toEqual({ scope: "all", elsewhere: "", rent: "" });
  });

  it("a browser that will not store loses nothing but the answers", () => {
    const s = { getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => {} };
    expect(() => writeTaxAnswers(s, "W1", 2026, { scope: "all", elsewhere: "", rent: "" })).not.toThrow();
    expect(readTaxAnswers(s, "W1", 2026)).toBeNull();
  });

  it("opening the page with kept answers estimates from them at once and folds the questions", async () => {
    const outcome = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
    expect(outcome.status).toBe("ok");
    const posted: string[] = [];
    const year = Number(lagosToday().slice(0, 4));
    const { render, settle, ResultView } = await mountTaxPage(
      async (_u, init) => {
        posted.push(init.body);
        return Response.json(outcome);
      },
      { [`caracal.taxAnswers.${WALLET}`]: JSON.stringify({ taxYear: year, scope: "all", elsewhere: "", rent: "600000" }) },
    );
    await settle();
    expect(posted).toHaveLength(1);
    const sent = JSON.parse(posted[0]!);
    expect(sent).toMatchObject({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } });
    const tree = render();
    expect(walk(tree, (e) => e.type === ResultView)).toHaveLength(1);
    const fold = walk(tree, (e) => typeof e.type === "function" && (e.type as { name?: string }).name === "AnswersFold")[0]!;
    expect(fold.props.folded).toBe(true);
    expect(fold.props.scope).toBe("all");
    expect(fold.props.rent).toBe("600000");
  });

  it("control: without kept answers nothing is sent until Estimate is pressed", async () => {
    const posted: string[] = [];
    const { render, settle } = await mountTaxPage(async (_u, init) => {
      posted.push(init.body);
      return Response.json({ error: "x" });
    });
    await settle();
    expect(posted).toHaveLength(0);
    const fold = walk(render(), (e) => typeof e.type === "function" && (e.type as { name?: string }).name === "AnswersFold")[0]!;
    expect(fold.props.folded).toBe(false);
  });
});
