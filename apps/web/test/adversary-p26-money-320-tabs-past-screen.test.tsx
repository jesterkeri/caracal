// Adversary p26 (a01782a): on a 320 px phone every Money tab is wider than the screen. The page scrolls sideways, and the hero
// card, the "By month" chart card, the lists and the Savings / Spending / Earnings tab strip all end past the screen's right
// edge (Chromium at 320 px: document scrollWidth 328 on Earnings, 345 on Savings, 331 on Spending; the Spending tab chip ends at
// x=325, the card it sits in ends at x=304). The cause is the segmented tab strip (.mo-tabs): its three chips are
// `flex: 1 1 0` with the default `min-width: auto`, so they cannot go below their text plus 28 px of padding (about 97 px each,
// 313 px with the gaps), which is wider than the 288 px column a 320 px phone leaves; the strip's grid item (.mo-tabwrap, in the
// .mo grid whose column is `auto`) takes that width and drags every card in the column with it.
//
// Promise: docs/decisions.md 2026-12-01 "Adversary p25 on the p24 fix" and the port's rule: every figure or fact is readable at
// every width from 320 to 1440 px, "never running past the screen or its card". 360 px and wider are fine; 320 is the narrowest
// width the brief lists.
//
// Real: MoneyPage to static markup (its own hooks, a fixed useMoney) laid out in Chromium with the real stylesheets the Money
// route loads (globals.css, design/tokens, app, bridge, profile, invoices, money, bridge-money; layout order, then page order).
// Faked: the useMoney hook (fixed state), today's date, the snackbar. Needs the Chromium of the brief (read only); without it
// the test fails with a clear error rather than passing.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP26MONEYTABSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PAYER = "GPAYERP26MONEYTABSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
const payment = { id: "0000000000000001-0000000001", txHash: "1".repeat(64), date: "2026-11-27", occurredAt: "2026-11-27T10:00:00Z", amount: "250.0000000", goal: "0.0000000", tax: "0.0000000", from: PAYER, invoiceRef: "INV-1", rate };
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITP26", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP26", payments: [payment], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const html = renderToStaticMarkup(<MoneyPage />);
const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/styles/design/profile.css", "../src/styles/design/invoices.css", "../src/styles/design/money.css", "../src/styles/design/bridge-money.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
// Changed by the caller (disclosed in docs/decisions.md, Adversary p26): the browser is launched with the library path it needs
// on this machine, so the suite's ordinary run measures it; where that browser is not installed (CI, another machine) the
// suite is reported as skipped, never as passed. The assertions are unchanged.
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
/** The few calls of playwright-core this test makes (the package is outside this repo, so its types are not installed here). */
type Playwright = {
  chromium: {
    launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{
      newPage(o: { viewport: { width: number; height: number } }): Promise<{ setContent(h: string): Promise<void>; evaluate<T>(f: () => T): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

/** Lays the real Money page out at `width` px and returns how far the document and the tab strip's last chip reach. */
async function measure(width: number) {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell">${html}</div></body></html>`);
    return await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const chips = [...document.querySelectorAll(".mo-tabs .fchip")].map((c) => ({ text: c.textContent, right: c.getBoundingClientRect().right }));
      return { vw, scrollWidth: document.documentElement.scrollWidth, chips };
    });
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary p26: Money fits a 320 px phone", () => {
  it("control: the page is laid out and the three tab chips are drawn", async () => {
    const m = await measure(360);
    expect(m.chips.map((c) => c.text)).toEqual(["Earnings", "Savings", "Spending"]);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.vw);
  }, 60_000);

  it("at 320 px the page is no wider than the screen and every tab chip ends inside it", async () => {
    const m = await measure(320);
    expect(m.vw).toBe(320);
    expect(Math.max(...m.chips.map((c) => c.right))).toBeLessThanOrEqual(m.vw);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.vw);
  }, 60_000);
});
