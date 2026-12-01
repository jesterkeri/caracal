// Adversary p6 (frame, 7f63bde; the skip link is new, 651a990 had none): "Skip to content" points at #main, but two framed
// pages (/wallet and /split) draw <main className="page"> with no id, so on them the link goes nowhere.
//
// Promise: docs/decisions.md 1 Dec ("every control stays reachable and correctly named"): a control the layout puts on every
// page must work on every page it appears on. /split and /wallet show the frame; /signin and /privacy are public pages whose
// <main> also has no id, and the skip link in the layout is above them all.
//
// Real: src/app/layout.tsx and every src/app/**/page.tsx read from disk (the rule is on what the files render).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP = resolve(__dirname, "../src/app");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? pages(p) : n === "page.tsx" ? [p] : [];
  });
}

describe("adversary p6: the layout's skip link has a target on every page", () => {
  it("control: the layout links to #main", () => {
    expect(readFileSync(join(APP, "layout.tsx"), "utf8")).toMatch(/href="#main"/);
  });

  it("every page that draws a <main> gives it id=\"main\"", () => {
    const without = pages(APP)
      .filter((f) => /<main[\s>]/.test(readFileSync(f, "utf8")))
      .filter((f) => !/<main[^>]*\bid="main"/.test(readFileSync(f, "utf8")))
      .map((f) => relative(APP, f));
    expect(without).toEqual([]);
  });
});
