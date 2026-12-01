// Codex release R3 (REVISE at 6d882c3) #1: when storage refuses both the update and the removal of kept tax answers, the
// older answers stay readable. No estimate may then run, now or on a later visit that would restore them: the page says
// why instead (fail closed).
import { afterEach, describe, expect, it } from "vitest";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";
import { WALLET } from "./adversary-t1-harness";
import { cleanUp, mountTaxPage } from "./adversary-t2-page-harness";
import { lagosToday } from "../src/lib/money/derive";

afterEach(cleanUp);

const OLD = { scope: "all" as const, elsewhere: "", rent: "600000" };
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join("") : typeof n === "string" ? n : typeof n === "object" && n !== null ? text((n as { props?: { children?: unknown } }).props?.children) : "");

describe("Codex release R3 #1: older tax answers that cannot be replaced or removed", () => {
  it("the write says the newer answers were not kept while the older ones stay", () => {
    const m = new Map<string, string>();
    const ok = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(writeTaxAnswers(ok, "W", 2026, OLD)).toBe(true);
    const stuck = { ...ok, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("locked"); } };
    expect(writeTaxAnswers(stuck, "W", 2026, { scope: "all", elsewhere: "", rent: "0" })).toBe(false);
    expect(writeTaxAnswers(stuck, "W", 2026, { scope: "all", elsewhere: "", rent: "0".repeat(41) })).toBe(false);
    expect(readTaxAnswers(ok, "W", 2026)).toEqual(OLD);
  });

  it("control: a refused write with nothing kept before still estimates (nothing older can come back)", () => {
    const m = new Map<string, string>();
    const stuck = { getItem: (k: string) => m.get(k) ?? null, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("locked"); } };
    expect(writeTaxAnswers(stuck, "W", 2026, OLD)).toBe(true);
  });

  it("a visit (a reload) that finds those older answers does not estimate from them, and says why", async () => {
    const posted: string[] = [];
    const year = Number(lagosToday().slice(0, 4));
    const { render, settle } = await mountTaxPage(
      async (_u, init) => {
        posted.push(init.body);
        return Response.json({ error: "x" });
      },
      { [`caracal.taxAnswers.${WALLET}`]: JSON.stringify({ taxYear: year, ...OLD }) },
      true,
    );
    await settle();
    expect(posted).toHaveLength(0);
    expect(text(render())).toContain("would not save your new answers");
  });
});
