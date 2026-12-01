// Adversary w2 (10237be): the Receive money sheet cannot be seen on a phone.
//
// Promise (brief spec A): the + menu's "Receive money" (/home#receive) "opens a sheet offering Send an invoice and the
// wallet address"; All: "nothing covered, cut or pushed off screen at 390 px".
// ReceiveMoney is mounted by Home inside `.head-actions` (home/page.tsx), and app.css has `.head-actions { display: none }`
// below 1024 px (the + menu is the phone's only way in). A <dialog> opened with showModal() inside a display:none ancestor
// is not rendered, so on a phone the + menu's Receive money opens a sheet nobody can see, with the page behind it inert.
//
// Real: the real ReceiveMoney (React state stubbed so the sheet's content is in the markup, as the i50 test does), placed
// where Home places it (inside `.page-head .head-actions`), laid out in local headless Chromium with the real stylesheets,
// then opened the way Sheet opens it (showModal). Skipped (never passed) where that browser is not installed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("react-dom");
  vi.doUnmock("react");
  vi.resetModules();
});

const PORTAL_BODY = { portal: "body" };
async function sheetMarkup(): Promise<string> {
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    // call order in ReceiveMoney: open, said
    const states = [true, null];
    let i = 0;
    return { ...actual, default: actual, useState: (init: unknown) => [i < states.length ? states[i++] : (i++, init), () => {}], useEffect: () => {} };
  });
  // Harness change (disclosed, 1 Dec fix): static markup cannot run a portal, so createPortal is stood in for by a marker
  // whose content opened() moves to <body>, where React DOM's createPortal(node, document.body) puts it. The assertions
  // are unchanged. Without a portal there is no marker, and the sheet stays inside .head-actions, as before the fix.
  vi.doMock("react-dom", async () => {
    const actual = await vi.importActual<typeof import("react-dom")>("react-dom");
    const { createElement } = await vi.importActual<typeof import("react")>("react");
    return { ...actual, default: actual, createPortal: (node: unknown, to: unknown) => createElement("div", { "data-portal": to === PORTAL_BODY ? "body" : "elsewhere" }, node as never) };
  });
  vi.stubGlobal("document", { body: PORTAL_BODY });
  const mod = await import("../src/app/home/receive");
  return renderToStaticMarkup(mod.ReceiveMoney({ wallet: "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX" }) as never);
}

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/app/home/receive.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
type Playwright = {
  chromium: {
    launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{
      newPage(o: { viewport: { width: number; height: number } }): Promise<{ setContent(h: string): Promise<void>; evaluate<T>(f: () => T | Promise<T>): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

async function open<T>(width: number, body: string, read: () => T | Promise<T>): Promise<T> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div class="page-head"><div><h1>Home</h1></div><div class="head-actions">${body}</div></div></main></div></body></html>`);
    return await page.evaluate(read);
  } finally {
    await browser.close();
  }
}

/** Sheet.open() does exactly this when `open` turns true; then where the sheet's title is on screen, and who is on top there. */
const opened = async () => {
  document.querySelectorAll('[data-portal="body"]').forEach((m) => {
    while (m.firstChild) document.body.appendChild(m.firstChild);
    m.remove();
  });
  const d = document.querySelector("dialog.sheet") as HTMLDialogElement;
  d.showModal();
  // Measured once the sheet has finished rising (app.css .sheet.open, at most 400 ms), not on its first frame.
  await new Promise((r) => setTimeout(r, 700));
  const h = document.getElementById("rcv-title") as HTMLElement;
  const r = h.getBoundingClientRect();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { isOpen: d.open, titleW: Math.round(r.width), titleH: Math.round(r.height), titleIsTopmost: top === h || h.contains(top) };
};

describe.skipIf(!HAS_BROWSER)("adversary w2: the Receive money sheet on screen", () => {
  it("control: on a wide window (the header actions are shown) the opened sheet is drawn and on top", async () => {
    const g = await open(1280, await sheetMarkup(), opened);
    expect(g.isOpen).toBe(true);
    expect(g.titleH).toBeGreaterThan(0);
    expect(g.titleIsTopmost).toBe(true);
  }, 60_000);

  it("at 390 px, where the + menu is the way in, the opened sheet is drawn and on top", async () => {
    const g = await open(390, await sheetMarkup(), opened);
    expect(g.isOpen).toBe(true);
    expect(g.titleH).toBeGreaterThan(0);
    expect(g.titleIsTopmost).toBe(true);
  }, 60_000);
});
