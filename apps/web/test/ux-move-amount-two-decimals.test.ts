// The Move to Spend sheet writes USDC with two decimals ("190.50") as the rest of the app does, without changing the value.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unitsPlain, unitsPlain2 } from "../src/lib/money/format";

const U = (s: string) => BigInt(Math.round(Number(s) * 10_000_000));

describe("unitsPlain2", () => {
  it("pads to two decimals", () => {
    expect(unitsPlain2(U("190.5"))).toBe("190.50");
    expect(unitsPlain2(U("100"))).toBe("100.00");
    expect(unitsPlain2(BigInt(0))).toBe("0.00");
  });
  it("keeps every exact digit past the cent, and the value", () => {
    expect(unitsPlain2(BigInt(1903456789))).toBe("190.3456789");
    expect(unitsPlain2(U("12.25"))).toBe("12.25");
    for (const u of [U("190.5"), U("7"), BigInt(1903456789)]) expect(Number(unitsPlain2(u))).toBe(Number(unitsPlain(u)));
  });
});

describe("the sheet", () => {
  const src = readFileSync(new URL("../src/app/money/sheets.tsx", import.meta.url), "utf8");
  const move = src.slice(src.indexOf("function MoveForm"));
  it("shows its amounts with two decimals, and still hands the exact plain value to the split page", () => {
    expect(move).toContain("useState(unitsPlain2(pot))");
    expect(move).toContain("from your Goal pot of {unitsPlain2(pot)} USDC");
    expect(move).toContain("splitMoveHref(unitsPlain(v!))");
  });
});
