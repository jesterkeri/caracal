// Adversary y1 (f8b3539): kept Tax answers are filed under the clock's year, not under the year the estimate is for.
//
// Promise (brief spec C): "Tax answers are kept per wallet and tax year in this browser; on a later visit they are
// restored, the estimate runs by itself for that wallet ... Answers from one wallet or year are never used for another."
// The year an answer belongs to is the year of the estimate it was given for. pipeline.ts fixes that: TAX_YEAR = 2026, and the
// page's button reads "Estimate my 2026 tax". tax/page.tsx files and looks the answers up under
// `Number(lagosToday().slice(0, 4))`, the year on the wall clock. From 1 Jan 2027, while the page still estimates 2026:
//   - the 2026 answers the person gave are not restored (the page asks again, and the estimate does not run by itself), and
//   - answers given now for the 2026 estimate are filed as 2027's, so they are restored for, and used by, the 2027 estimate
//     once TAX_YEAR moves on: one year's answers used for another.
// Real: the real /tax page (state and effects by the t2 harness), answers.ts, the real storage key. Faked: the clock
// (Date only), fetch, React's useState and useEffect (the harness).
import { afterEach, describe, expect, it, vi } from "vitest";
import { TAX_YEAR } from "../src/lib/tax/pipeline";
import { WALLET } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage } from "./adversary-t2-page-harness";

afterEach(() => {
  vi.useRealTimers();
  cleanUp();
});

describe("adversary y1: the year kept answers belong to", () => {
  it("control: on 5 Dec 2026 the page estimates the tax year the answers were kept for, so they are restored", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    const posted: string[] = [];
    await mountTaxPage(
      async (_u, init) => {
        posted.push(init.body);
        return Response.json({ error: "x" });
      },
      { [`caracal.taxAnswers.${WALLET}`]: JSON.stringify({ taxYear: TAX_YEAR, scope: "all", elsewhere: "", rent: "600000" }) },
    );
    expect(posted).toHaveLength(1);
  });

  it("on 5 Jan 2027, while the page still estimates the 2026 tax, the 2026 answers kept for it are restored", async () => {
    expect(TAX_YEAR).toBe(2026); // the page's "Estimate my 2026 tax" is still the estimate on offer
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-05T10:00:00Z"));
    const posted: string[] = [];
    await mountTaxPage(
      async (_u, init) => {
        posted.push(init.body);
        return Response.json({ error: "x" });
      },
      { [`caracal.taxAnswers.${WALLET}`]: JSON.stringify({ taxYear: TAX_YEAR, scope: "all", elsewhere: "", rent: "600000" }) },
    );
    expect(posted).toHaveLength(1);
  });
});
