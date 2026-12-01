// Adversary x1 (f8b3539): the "Pay link ready" and "Waiting for your passkey" stages cut off what they must show at 390 and 320 px.
//
// Promise (brief spec 2 and 6): "Pay link ready" shows THAT invoice's link, amount, client and due date; "nothing covered, cut
// or pushed off screen at 390 px (and 320 px)".
// The sheet's link card uses the design's `.lk-url` (styles/design/invoices.css: overflow hidden, ellipsis, nowrap). The detail
// pane and the list rows override it to wrap (invoices.css `.iv-detail .lk-url`, `.iv-body .lk-url`), but the ready stage has no
// such rule, so a real pay link (/pay/<56 char split>/<32 char ref>) is cut with an ellipsis on a phone, and the part that tells two
// invoices apart (the reference, at the end) is the part that is lost. A client name of 120 characters without a space
// (the field's maximum) is pushed past the sheet in both stages: `.nv-center p` sets no overflow-wrap.
//
// Real: the real NewInvoice (React state stubbed by call position: open, sent, ready, copied) to static markup, laid out in a
// local headless Chromium with the real stylesheets, as adversary-i50-invoice-status-chip-nowrap-390.test.tsx does.
// Skipped (never passed) where that browser is not installed. Geometry only.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const LINK = `https://caracal.example/pay/${SPLIT}/${REF}`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.resetModules();
});

/** The real NewInvoice with React's state stubbed to `states`, in call order, as static markup (the dialog drawn open). */
async function sheet(states: unknown[], draft: { amount: string; client: string }, busy: string | null): Promise<string> {
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return { ...actual, default: actual, useState: (init: unknown) => [i < states.length ? states[i++] : (i++, init), () => {}], useEffect: () => {} };
  });
  vi.stubGlobal("window", { localStorage: memoryStorage().localStorage, location: { origin: "https://caracal.example", hash: "" } });
  const mod = await import("../src/app/invoices/new-invoice");
  const html = renderToStaticMarkup(
    mod.NewInvoice({ busy, notice: null, noticeClass: "msg", tone: "bad", draft: { account: "A", description: "", restore: () => {}, ...draft }, children: null }) as never,
  );
  return html.replace("<dialog ", "<dialog open ");
}

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/styles/design/invoices.css", "../src/styles/design/bridge-money.css", "../src/styles/design/bridge-profile.css", "../src/app/invoices/invoices.css"].map(css).join("\n");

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

/** Whether the link is cut (its text is wider than its box), and whether the stage's text runs past the dialog. */
const geometry = () => {
  const url = document.querySelector(".lk-url") as HTMLElement | null;
  const dialog = document.querySelector("dialog") as HTMLElement;
  const dr = dialog.getBoundingClientRect();
  let textRight = 0;
  document.querySelectorAll(".nv-center p").forEach((p) => {
    const range = document.createRange();
    range.selectNodeContents(p);
    textRight = Math.max(textRight, Math.round(range.getBoundingClientRect().right));
  });
  return {
    linkCut: url ? url.scrollWidth > url.clientWidth : false,
    textRight,
    dialogRight: Math.round(dr.right),
    screen: document.documentElement.clientWidth,
    pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
};

const READY = (client: string) => ({ link: LINK, amount: "150", client, dueOn: "2026-12-15" });

describe.skipIf(!HAS_BROWSER)("adversary x1: the sheet's ready and waiting stages at phone widths", () => {
  for (const width of [390, 320]) {
    it(`${width} px: control, an ordinary client name stays inside the sheet on both stages`, async () => {
      for (const html of [
        await sheet([true, false, READY("Ada Lovelace Engineering Ltd"), null], { amount: "", client: "" }, null),
        await sheet([true, true, null, null], { amount: "150", client: "Ada Lovelace Engineering Ltd" }, "Opening the invoice on Stellar. Approve it with your passkey."),
      ]) {
        const g = await layout(width, html, geometry);
        expect(g.textRight).toBeGreaterThan(0);
        expect(g.textRight).toBeLessThanOrEqual(g.dialogRight);
      }
    }, 60_000);

    it(`${width} px: the pay link on "Pay link ready" is shown whole, not cut with an ellipsis`, async () => {
      const html = await sheet([true, false, READY("Ada Ltd"), null], { amount: "", client: "" }, null);
      expect(html).toContain(REF);
      const g = await layout(width, html, geometry);
      expect(g.linkCut).toBe(false);
    }, 60_000);

    it(`${width} px: a 120 character client name without a space stays inside the sheet on "Pay link ready"`, async () => {
      const html = await sheet([true, false, READY("A".repeat(120)), null], { amount: "", client: "" }, null);
      const g = await layout(width, html, geometry);
      expect(g.textRight).toBeLessThanOrEqual(g.dialogRight);
      expect(g.pageScrollsSideways).toBe(false);
    }, 60_000);

    it(`${width} px: the same name stays inside the sheet on "Waiting for your passkey"`, async () => {
      const html = await sheet([true, true, null, null], { amount: "150", client: "A".repeat(120) }, "Opening the invoice on Stellar. Approve it with your passkey.");
      const g = await layout(width, html, geometry);
      expect(g.textRight).toBeLessThanOrEqual(g.dialogRight);
      expect(g.pageScrollsSideways).toBe(false);
    }, 60_000);
  }
});
