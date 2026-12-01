// Adversary i50 (release/dec1 at e021504): the status line of an invoice row is cut off at 390 px.
//
// Promise (brief spec): "nothing covered, cut or pushed off screen at 390 px" on the invoice pages.
// /invoices draws each row's state in a `.chip` (app.css line 108: white-space: nowrap, a one-line pill). The states that
// matter most to the freelancer are sentences, not labels: CANCELLING_TEXT ("... Do not share its pay link meanwhile: it may
// stop working"), MAY_OPEN ("... reload the page in a few minutes before removing it"), AHEAD_TEXT. Inside the nowrap chip they
// stay on one line, past the card and the screen, so the warning cannot be read on a phone.
//
// Real: the real InvoicesPage (React state stubbed, as test/adversary-i49-invoice-figures-390.test.tsx does) to static markup,
// laid out in a local headless Chromium with the real stylesheets the app loads. Tailwind is not compiled in this harness, so
// `.self-start` (the one utility the chip row needs) is added by hand, as Tailwind defines it. Skipped (never passed) where that
// browser is not installed. Geometry only, no font assumed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";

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

const base = { invoice_ref: REF, split: SPLIT, client_name: "Ada Ltd", description: "", created_at: "2026-12-01T10:00:00Z", opens_by_ledger: 5000, txHash: null };
const open = { amount: BigInt(1_500_000_000), status: "open" as const };
const invoices = (r: object) =>
  markup(() => import("../src/app/invoices/page") as never, [{ kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [{ ...base, ...r }] }, "", "", "", null, null, null, "bad"], {});

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css"].map(css).join("\n") + "\n.self-start{align-self:flex-start}\n";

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

/** Where the status sentence ends against the screen and its card, and whether the page scrolls sideways. */
const statusGeometry = () => {
  // Selectors moved with the design's list (1 Dec, disclosed): the status sentence is in the invoice's detail card.
  const item = document.querySelector("article.iv-detail") as HTMLElement;
  const p = item.querySelector(".chip p, .dt-state") as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(p);
  const text = range.getBoundingClientRect();
  return {
    words: (p.textContent ?? "").split(/\s+/).length,
    textRight: Math.round(text.right),
    screen: document.documentElement.clientWidth,
    cardRight: Math.round(item.getBoundingClientRect().right),
    pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
};

describe.skipIf(!HAS_BROWSER)("adversary i50: an invoice row's status sentence at 390 px", () => {
  it("control: a short status (Paid) sits inside the card and the screen", async () => {
    const g = await layout(390, await invoices({ chain: { ...open, status: "paid" } }), statusGeometry);
    expect(g.textRight).toBeLessThanOrEqual(g.cardRight);
    expect(g.pageScrollsSideways).toBe(false);
  }, 60_000);

  it("a cancellation whose answer was lost: the warning not to share the link stays on the screen", async () => {
    const g = await layout(390, await invoices({ chain: open, cancelling: 1234567 }), statusGeometry);
    expect(g.words).toBeGreaterThan(20);
    expect(g.textRight).toBeLessThanOrEqual(g.cardRight);
    expect(g.pageScrollsSideways).toBe(false);
  }, 60_000);

  it("an entry that may still open (MAY_OPEN): the instruction to reload before removing it stays on the screen", async () => {
    const g = await layout(390, await invoices({ chain: null, mayOpen: true }), statusGeometry);
    expect(g.textRight).toBeLessThanOrEqual(g.cardRight);
    expect(g.pageScrollsSideways).toBe(false);
  }, 60_000);
});
