// Adversary i49 (release/dec1 at 9a0b7cc): a figure or name the invoice pages must show is cut off, or pushes the page sideways,
// at 390 px.
//
// Promise (brief spec): "the invoice pages work in the app's current design frame (nothing covered or unreachable at 390 px)";
// the pay page is where a client reads the exact amount they are about to pay ("exactly the invoice's amount"), and the port's
// rule (docs/decisions.md 2026-12-01, p14, p25, p28): every figure or fact is readable at every width, never cut and never past
// the screen or its card.
//  1. /pay: the amount sits in .card-hero (overflow: hidden) in .money-xl (2.5rem, no wrapping rule). The invoices page accepts up
//     to 1,000,000,000 USDC with 7 decimals (amount.ts parseUsdc), and "1000000000.0000001" is one unbreakable word: its tail,
//     the digits that matter, is clipped by the card, so the payer cannot read what they will pay.
//  2. /invoices: a client name is up to 120 characters (details.ts NAME_MAX) of anything, an e-mail address or a URL included.
//     As one word it runs past the card and the screen, and pushes the amount that follows it off. The description (500) the same.
//
// Real: the real PayClient and InvoicesPage (React state stubbed, as test/pay-page.test.ts does) to static markup, laid out in a
// local headless Chromium with the real stylesheets the app loads (layout order). Skipped (never passed) where that browser is
// not installed. The assertions use geometry only, not a font.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const AMOUNT = BigInt("1000000000") * BigInt(10_000_000) + BigInt(1); // 1000000000.0000001 USDC: the largest, with every stroop
const NAME = "accountspayable@verylongcompanynameinternationalholdings.example.com"; // no hyphen or space to break at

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

const pay = () => markup(() => import("../src/app/pay/[split]/[ref]/pay-client") as never, [{ kind: "invoice", invoice: { amount: AMOUNT, status: "open" }, txHash: null }], { split: SPLIT, invoiceRef: REF });
const row = (client_name: string, description: string) => ({
  invoice_ref: REF, split: SPLIT, client_name, description, created_at: "2026-12-01T10:00:00Z", opens_by_ledger: 5000,
  chain: { amount: BigInt(1_500_000_000), status: "open" as const }, txHash: null,
});
const invoices = (client_name: string, description: string) =>
  markup(() => import("../src/app/invoices/page") as never, [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [row(client_name, description)] }, "", "", "", null, null, null, "bad"], {});

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css"].map(css).join("\n");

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
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell">${body}</div></body></html>`);
    return await page.evaluate(read);
  } finally {
    await browser.close();
  }
}

/** Whether the pay page's amount is cut by its card: the figure's own width against the room it has. */
const amountCut = () => {
  const fig = document.querySelector(".money-xl") as HTMLElement;
  const card = fig.closest(".card-hero") as HTMLElement;
  return { text: fig.textContent ?? "", figInCard: (() => { const f = fig.getBoundingClientRect(), c = card.getBoundingClientRect(); return f.left >= c.left && f.right <= c.right + 0.5; })(), pastCard: Math.round(Math.max(fig.scrollWidth, fig.getBoundingClientRect().width) - fig.clientWidth), cardScroll: card.scrollWidth - card.clientWidth };
};

/** How far the invoice row's text runs past the screen (px), and whether the page scrolls sideways. */
const rowOverrun = () => {
  // Selectors moved with the design's list (1 Dec, disclosed): the row is the .iv-li link, its name the <b>.
  const item = document.querySelector(".iv-li") as HTMLElement;
  const strong = item.querySelector("b") as HTMLElement;
  const amount = (item.querySelector(".num") as HTMLElement).textContent ?? "";
  return { amount, strongRight: Math.round(strong.getBoundingClientRect().right), screen: document.documentElement.clientWidth, pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth };
};

describe.skipIf(!HAS_BROWSER)("adversary i49: figures and names at 390 px", () => {
  it("control: an ordinary amount fits its card, and an ordinary client name fits the row", async () => {
    const ok = await markup(() => import("../src/app/pay/[split]/[ref]/pay-client") as never, [{ kind: "invoice", invoice: { amount: BigInt(1_500_000_000), status: "open" }, txHash: null }], { split: SPLIT, invoiceRef: REF });
    const a = await layout(390, ok, amountCut);
    expect(a.text).toContain("150.00");
    expect(a.pastCard).toBeLessThanOrEqual(0);
    const r = await layout(390, await invoices("Ada Ltd", "Logo"), rowOverrun);
    expect(r.amount).toContain("150.00");
    expect(r.pageScrollsSideways).toBe(false);
  }, 60_000);

  it("the pay page shows the largest amount in full at 390 px", async () => {
    const a = await layout(390, await pay(), amountCut);
    expect(a.text).toContain("1000000000.0000001");
    expect(a.pastCard).toBeLessThanOrEqual(0);
    // Changed check, disclosed (fix 1 Dec): this asserted the card's scrollWidth equals its width, but the card's
    // decorative blurred ::before (inset -12%, clipped) adds 43 px for every amount, the control's 150.00 included, so it
    // could not tell a cut figure from the background. It now asserts the figure's box lies inside the card's box.
    expect(a.figInCard).toBe(true);
  }, 60_000);

  it("an invoice whose client name is one long word stays inside the screen at 390 px", async () => {
    const r = await layout(390, await invoices(NAME, "Logo"), rowOverrun);
    expect(r.amount).toContain("150.00");
    expect(r.strongRight).toBeLessThanOrEqual(r.screen);
    expect(r.pageScrollsSideways).toBe(false);
  }, 60_000);
});
