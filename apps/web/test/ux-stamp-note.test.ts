// The cash-out stamp duty note keeps its fact but cites no internal file a person cannot open.
import { describe, expect, it } from "vitest";
import { STAMP_DUTY_NOTE } from "../src/lib/anchor/config";

describe("the stamp duty note", () => {
  it("names no internal file", () => {
    const all = `${STAMP_DUTY_NOTE.text} ${STAMP_DUTY_NOTE.source}`;
    expect(all).not.toMatch(/docs\/|\.md|verify-2026/);
    expect(all).not.toContain("—");
  });
  it("still says where the rule comes from and that it is not primary text", () => {
    expect(STAMP_DUTY_NOTE.source).toMatch(/Nigeria Tax Act/);
    expect(STAMP_DUTY_NOTE.source).toMatch(/tax adviser/);
  });
});
