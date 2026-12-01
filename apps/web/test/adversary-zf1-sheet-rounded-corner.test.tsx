// Adversary zf1: a click on the dimmed page inside the sheet's rounded corner.
//
// Promise (brief, Sheet): "a click or tap on the dimmed page outside the sheet's box closes it (mouse, touch and pen, anywhere
// outside, including the screen's edges and corners)."
// The sheet has a rounded border radius, so at each rounded corner of its bounding rectangle a small patch of the dimmed page
// shows through. A click there lands on the backdrop (the event target is the dialog), but ui.tsx Sheet judges "outside" by the
// bounding rectangle only, so it reads that click as inside the box and stays open.
//
// Real: the real Sheet bundled with Vite (adversary-ze1-bundle.cjs) in local headless Chromium with the real stylesheets, at a
// laptop width (centred dialog, all four corners round) and a phone width (bottom sheet, top corners round).
// Skipped (never passed) where that browser is not installed.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);

type Page = {
  setContent(h: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T>(f: () => T): Promise<T>;
  mouse: { click(x: number, y: number): Promise<void> };
};
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> } };

let script: Promise<string> | null = null;
const bundle = (): Promise<string> =>
  (script ??= new Promise((resolve, reject) =>
    execFile(process.execPath, [fileURLToPath(new URL("./adversary-ze1-bundle.cjs", import.meta.url))], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60_000, env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } }, (e: Error | null, out: string, err: string) =>
      e ? reject(new Error(`bundle failed: ${e.message} ${err.slice(0, 500)}`)) : resolve(out),
    ),
  ));

/** Opens the real Sheet at `width`, clicks 3 px inside the dialog's top-left bounding corner, and says whether it is still open. */
async function cornerClickLeavesOpen(width: number): Promise<boolean> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div id="root"></div></main></div></body></html>`);
    await page.addScriptTag({ content: await bundle() });
    await page.waitForTimeout(900);
    const pt = await page.evaluate(() => {
      const d = document.querySelector("dialog.sheet") as HTMLDialogElement;
      const r = d.getBoundingClientRect();
      return { x: r.left + 3, y: r.top + 3, radius: getComputedStyle(d).borderTopLeftRadius };
    });
    expect(parseFloat(pt.radius), "the sheet's top-left corner is rounded").toBeGreaterThan(10);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(200);
    return await page.evaluate(() => !!document.querySelector("dialog.sheet[open]"));
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary zf1: the sheet's rounded corners", () => {
  it("a click on the dimmed page in the centred dialog's rounded top-left corner closes it (1280 px)", async () => {
    expect(await cornerClickLeavesOpen(1280), "a click on the dimmed page, in the corner the rounded sheet leaves bare, did not close it").toBe(false);
  }, 90_000);

  it("a click on the dimmed page in a phone sheet's rounded top-left corner closes it (390 px)", async () => {
    expect(await cornerClickLeavesOpen(390), "a click on the dimmed page, in the corner the rounded sheet leaves bare, did not close it").toBe(false);
  }, 90_000);
});
