// Adversary i48 (release/dec1 at fcea113: invoices merged into the design port).
//
// Promise (brief spec): "the skip link has a target" and no dead link on an invoice flow. The layout draws
// <a class="skip" href="#main"> above every page, /pay included (AppNav hides only the navigation there).
//  1. The public pay page's <main> lives in pay-client.tsx, not in page.tsx, so adversary p6's sweep (which reads only
//     page.tsx files) never saw that it has no id="main": the skip link goes nowhere on /pay. Its loading fallback in
//     pay/[split]/[ref]/page.tsx has no <main> either.
//  2. "View the receipt" (pay page) and the invoices page's paid rows link to /receipt/<tx hash>, but this build has no
//     src/app/receipt route (the receipt page is on feat/day2-split-receipt only), so every such link answers 404.
//
// Real: the source files are read from disk; the rules are on what the files render and which routes exist.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP = resolve(__dirname, "../src/app");
const read = (p: string) => readFileSync(join(APP, p), "utf8");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("adversary i48: the skip link has a target on the pay page", () => {
  it("control: the layout links to #main and the invoices page has that target", () => {
    expect(read("layout.tsx")).toMatch(/href="#main"/);
    expect(read("invoices/page.tsx")).toMatch(/<main[^>]*\bid="main"/);
  });

  it("the pay client's <main> has id=\"main\"", () => {
    const src = read("pay/[split]/[ref]/pay-client.tsx");
    expect(src).toMatch(/<main[\s>]/);
    expect(src).toMatch(/<main[^>]*\bid="main"/);
  });
});

describe("adversary i48: the invoice flow links only to routes this build has", () => {
  const routes = files(APP)
    .filter((f) => f.endsWith("page.tsx") || f.endsWith("route.ts"))
    .map((f) => f.slice(APP.length).replace(/\/(page\.tsx|route\.ts)$/, "") || "/");

  it("control: the pay page's own targets (/wallet, /invoices) exist", () => {
    expect(routes).toContain("/wallet");
    expect(routes).toContain("/invoices");
  });

  it("every /receipt/<hash> link on the pay and invoices pages has a /receipt route", () => {
    const linked = ["pay/[split]/[ref]/pay-client.tsx", "invoices/page.tsx"].filter((p) => /href=\{`\/receipt\//.test(read(p)));
    // Only a link that exists needs a route; removing the link is also a fix.
    const hasRoute = routes.some((r) => r.startsWith("/receipt/"));
    expect(linked.length === 0 || hasRoute, `links to /receipt/... in ${linked.join(", ")} but no route ${existsSync(join(APP, "receipt")) ? "page" : "directory"}`).toBe(true);
  });
});
