// Adversary zb1 (089ad3b): a closed Tax result card still shows the top of its content.
//
// Promise (brief spec C): "Result cards open and close"; a closed card must not leave its content on screen or reachable
// (result-view.tsx: "A closed card's body leaves the tab order", and the body is `inert`).
// money.css closes a card by `.ms-body { grid-template-rows: 0fr }` and `.ms-body > div { min-height: 0; overflow: hidden; opacity: 0 }`.
// bridge-tax.css then overrides, for every Tax card whatever its state:
//   .tx .ms-body > div { opacity: 1; padding-bottom: 14px; }
// so a closed card's body is fully opaque and keeps 14 px of padding. `overflow: hidden` clips at the padding box, so the
// first 14 px of the card's first line of text paint below the closed card's heading.
//
// Real: ResultView for the repo's own pipeline answer on a constructed payment (the t1 harness encoder), with React's
// useState stubbed so every Card is closed, laid out in local headless Chromium with the real stylesheets the Tax page loads.
// Skipped (never passed) where that browser is not installed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTaxEstimate } from "./tax-classify-harness";
import { WALLET, chain, deps, payment } from "./adversary-t1-harness";

afterEach(() => {
  vi.doUnmock("react");
  vi.resetModules();
});

async function markup(cardsOpen: boolean): Promise<string> {
  const out = await runTaxEstimate({ wallet: WALLET, annualRentNgn: "600000", otherIncome: { kind: "all-in-caracal" } }, deps(chain([payment("2026-11-25T10:00:00Z", 10_000_000_000)])));
  if (out.status !== "ok") throw new Error("expected an estimate");
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    // The only state ResultView and its cards hold is each Card's open flag.
    return { ...actual, default: actual, useState: () => [cardsOpen, () => {}] };
  });
  const mod = await import("../src/app/tax/result-view");
  return renderToStaticMarkup(mod.ResultView({ outcome: out }) as never);
}

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = [
  "../src/app/globals.css",
  "../src/styles/design/tokens.css",
  "../src/styles/design/app.css",
  "../src/styles/design/bridge.css",
  "../src/styles/design/profile.css",
  "../src/styles/design/invoices.css",
  "../src/styles/design/money.css",
  "../src/styles/design/tax.css",
  "../src/styles/design/bridge-tax.css",
]
  .map(css)
  .join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
type Playwright = {
  chromium: {
    launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{
      newPage(o: { viewport: { width: number; height: number } }): Promise<{ setContent(h: string): Promise<void>; evaluate<T>(f: () => T): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

async function layout<T>(width: number, body: string, read: () => T): Promise<T> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div class="mo tx">${body}</div></main></div></body></html>`);
    return await page.evaluate(read);
  } finally {
    await browser.close();
  }
}

/** For each closed card: the height its body takes and how opaque its content is. */
const closedBodies = () =>
  [...document.querySelectorAll<HTMLElement>('.ms-card[data-open="false"] .ms-body')].map((b) => {
    const inner = b.firstElementChild as HTMLElement;
    const clip = b.getBoundingClientRect();
    const first = (inner.firstElementChild as HTMLElement).getBoundingClientRect();
    // How many px of the card's own first block lie inside the closed body's painted box.
    const shown = Math.max(0, Math.min(first.bottom, clip.bottom) - Math.max(first.top, clip.top));
    return { id: b.id, bodyH: Math.round(clip.height), opacity: getComputedStyle(inner).opacity, shown: Math.round(shown) };
  });

describe.skipIf(!HAS_BROWSER)("adversary zb1: a closed Tax result card", () => {
  it("control: the markup has result cards, and open ones have a body", async () => {
    const html = await markup(true);
    expect(html).toContain('data-open="true"');
    const g = await layout(390, html, () => document.querySelectorAll('.ms-card[data-open="true"] .ms-body').length);
    expect(g).toBeGreaterThan(0);
  }, 60_000);

  it.each([390, 1280])("at %i px a closed card's body is not painted under its heading", async (w) => {
    const html = await markup(false);
    expect(html).toContain('data-open="false"');
    const bodies = await layout(w, html, closedBodies);
    expect(bodies.length).toBeGreaterThan(0);
    // A closed body is either collapsed to nothing or invisible; anything else leaves its first line showing.
    for (const b of bodies) expect(b.shown === 0 || Number(b.opacity) === 0, `${b.id}: ${b.shown}px of its content show, body ${b.bodyH}px high, opacity ${b.opacity}`).toBe(true);
  }, 60_000);
});
