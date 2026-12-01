// Adversary za2 (089ad3b): a realistic invoice amount makes the New invoice sheet scroll sideways at 320 px.
//
// Promise (brief spec 6): "Nothing covered, cut or pushed off screen at 390 px and 320 px."
// The form's amount is drawn at 3.25rem (styles/design/invoices.css .ah-line) in an input whose width follows its text up to
// 9ch (`style width: len+0.4 ch`, max-width 9ch). At 320 px the form column is only 240 px wide (dialog 320 minus the sheet's
// and the sheet-in's padding), so an ordinary amount such as 12500.75 (8 characters) is wider than the column and wider than
// the dialog: the dialog gains a sideways scroll and the "$" is pushed off its left edge. At 390 px the same amount fits.
//
// Real: the real InvoicesPage (React state stubbed by call position, as adversary-i50 does, with the New invoice sheet open)
// to static markup, laid out in a local headless Chromium with the real stylesheets. Skipped (never passed) where that browser
// is not installed. Geometry only.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

/** The component's own element tree with React's state stubbed to `states`, in order, as static markup. */
async function markup(load: () => Promise<{ default: (p: never) => unknown }>, states: unknown[], props: unknown): Promise<string> {
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return { ...actual, default: actual, useState: (init: unknown) => [i < states.length ? states[i++] : (i++, init), () => {}], useEffect: () => {} };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({}), HTTPS_RPC_REQUIRED: "https" }));
  vi.stubGlobal("window", { localStorage: memoryStorage().localStorage, location: { origin: "https://caracal.example" } });
  const mod = await load();
  return renderToStaticMarkup(mod.default(props as never) as never);
}

const form = async (amount: string) => {
  const html = await markup(
    () => import("../src/app/invoices/page") as never,
    // The page's nine states, then the sheet's own: open, sent, ready, copied.
    [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [] }, amount, "Ada Ltd", "", null, null, null, "bad", 0, true, false, null, null],
    {},
  );
  return html.replace("<dialog ", "<dialog open ");
};

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = [
  "../src/app/globals.css",
  "../src/styles/design/tokens.css",
  "../src/styles/design/app.css",
  "../src/styles/design/bridge.css",
  "../src/styles/design/invoices.css",
  "../src/styles/design/bridge-money.css",
  "../src/styles/design/bridge-profile.css",
  "../src/app/invoices/invoices.css",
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
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><main class="main"><div class="inv"><div class="shell">${body}</div></div></main></body></html>`);
    return await page.evaluate(read);
  } finally {
    await browser.close();
  }
}

/** Whether the sheet scrolls sideways. Runs in the page, so it is self-contained. */
const sideways = () => {
  const dialog = document.querySelector("dialog") as HTMLElement;
  return { scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth };
};

describe.skipIf(!HAS_BROWSER)("adversary za2: the New invoice sheet at phone widths with an ordinary amount", () => {
  it("control: 150 at 320 px does not scroll sideways", async () => {
    const g = await layout(320, await form("150"), sideways);
    expect(g.scrollWidth).toBeLessThanOrEqual(g.clientWidth);
  }, 60_000);

  it("control: 12500.75 at 390 px does not scroll sideways", async () => {
    const g = await layout(390, await form("12500.75"), sideways);
    expect(g.scrollWidth).toBeLessThanOrEqual(g.clientWidth);
  }, 60_000);

  it("12500.75 at 320 px does not scroll sideways", async () => {
    const g = await layout(320, await form("12500.75"), sideways);
    expect(g.scrollWidth).toBeLessThanOrEqual(g.clientWidth);
  }, 60_000);
});
