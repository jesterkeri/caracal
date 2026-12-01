// Spec: "a bad or oversized stored record is never used". A record whose rent or elsewhere answer is longer than the
// limit (or is not text) must read as no record, not as a record with that answer silently blanked: the page would then
// estimate with a different answer than the one stored, and write that back over it.
import { describe, expect, it } from "vitest";
import { readTaxAnswers } from "../src/lib/tax/answers";

const store = (v: unknown) => ({ getItem: () => JSON.stringify(v), setItem: () => {} });

describe("a damaged or oversized kept record is never used", () => {
  it("an oversized rent answer makes the whole record unusable", () => {
    const rent = "6".repeat(41);
    expect(readTaxAnswers(store({ taxYear: 2026, scope: "all", elsewhere: "", rent }), "W1", 2026)).toBeNull();
  });
  it("an oversized elsewhere answer makes the whole record unusable", () => {
    const elsewhere = "2".repeat(41);
    expect(readTaxAnswers(store({ taxYear: 2026, scope: "elsewhere", elsewhere, rent: "600000" }), "W1", 2026)).toBeNull();
  });
  it("a rent that is not text makes the whole record unusable", () => {
    expect(readTaxAnswers(store({ taxYear: 2026, scope: "all", elsewhere: "", rent: 600000 }), "W1", 2026)).toBeNull();
  });
});
