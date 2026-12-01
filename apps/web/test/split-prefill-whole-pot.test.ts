// A saved split can give one side the whole payment (/split takes Tax and Goal up to 100% together), so the Money page's
// Save split link must carry 100 too, not drop the link (adversary d15's fringe case). 101 and 100.5 stay refused.
import { describe, expect, it } from "vitest";
import { prefillOf } from "../src/lib/split/prefill";

describe("split prefill: a whole pot", () => {
  it("fills 100 and 100.00", () => {
    expect(prefillOf("?tax=0&goal=100")).toEqual({ newTax: "0", newGoal: "100" });
    expect(prefillOf("?tax=100.00&goal=0")).toEqual({ newTax: "100.00", newGoal: "0" });
  });

  it("still refuses past 100 and odd forms", () => {
    for (const v of ["101", "100.5", "100.", "1000", "+10", "9.999"]) expect(prefillOf(`?tax=${v}&goal=0`)).toEqual({});
  });
});
