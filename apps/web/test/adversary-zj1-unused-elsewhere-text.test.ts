// Promise (Tax answers kept between visits): the person's latest answers are kept, and an estimate is refused only when
// storage will neither save the new answers nor remove older ones. With scope "all" the "elsewhere" text is not an answer
// (writeTaxAnswers stores it as ""), so a long leftover in that field (typed, then the person chose "all") must not stop
// the real answers from being kept, nor refuse an estimate on a store that saves them fine.
import { afterEach, describe, expect, it } from "vitest";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";
import { cleanUp } from "./adversary-t2-page-harness";

afterEach(cleanUp);

const OLD = { scope: "elsewhere" as const, elsewhere: "1000", rent: "0" };
const LEFTOVER = "1".repeat(41);
const NEW = { scope: "all" as const, elsewhere: LEFTOVER, rent: "600000" };

function mem(removeThrows: boolean) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => {
      if (removeThrows) throw new Error("locked");
      m.delete(k);
    },
  };
}

describe("adversary zj1: a leftover elsewhere text under scope 'all' is not an answer", () => {
  it("the scope-all answers are kept as the latest record", () => {
    const s = mem(false);
    expect(writeTaxAnswers(s, "W", 2026, OLD)).toBe(true);
    expect(writeTaxAnswers(s, "W", 2026, NEW)).toBe(true);
    expect(readTaxAnswers(s, "W", 2026)).toEqual({ scope: "all", elsewhere: "", rent: "600000" });
  });

  it("a store that saves fine but will not remove is not refused (the new answers can replace the old)", () => {
    const s = mem(true);
    expect(writeTaxAnswers(s, "W", 2026, OLD)).toBe(true);
    expect(writeTaxAnswers(s, "W", 2026, NEW)).toBe(true);
    expect(readTaxAnswers(s, "W", 2026)).toEqual({ scope: "all", elsewhere: "", rent: "600000" });
  });
});
