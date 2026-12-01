// Promise (Tax answers kept between visits): estimate is refused only when storage will not let the "latest answers or
// none" rule hold. When nothing older can come back, it must not refuse. A store whose reads throw gives a later visit
// nothing to restore (readTaxAnswers answers null: "A record that cannot be read is no record", answers.ts header), so
// the new answers may be estimated.
import { afterEach, describe, expect, it } from "vitest";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";
import { cleanUp } from "./adversary-t2-page-harness";

afterEach(cleanUp);

const A = { scope: "all" as const, elsewhere: "", rent: "600000" };

describe("adversary zi1: a store that cannot be read holds nothing a later visit could restore", () => {
  it("writeTaxAnswers does not refuse when reads throw (nothing can come back) and writes/removals work", () => {
    const m = new Map<string, string>();
    const store = {
      getItem: (): string | null => {
        throw new Error("SecurityError");
      },
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
    expect(readTaxAnswers(store, "W", 2026)).toBeNull();
    expect(writeTaxAnswers(store, "W", 2026, A)).toBe(true);
  });
});
