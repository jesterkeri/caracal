// Adversary zg1: a click on the drawn sheet, just inside its rounded corner, while it pops open (1280 px).
//
// Promise (brief, Sheet): "Nothing a person does inside the drawn sheet closes it: clicks or taps anywhere on it."
// On a laptop the sheet opens with sheet-pop (scale 0.92 to 1, 400 ms), so for that time the drawn corner radius is 32 px * 0.92
// = 29.44 px on screen. ui.tsx Sheet's outside() uses the unscaled computed radius (32 px) with the scaled bounding rect, so a
// point on the drawn sheet within about 1 px of the curve is judged "on the bare patch", and a click there closes the sheet.
// The animation is paused at its first frame so the pointer lands on a known frame.
//
// Real: the real Sheet bundled with Vite (adversary-ze1-bundle.cjs) in local headless Chromium with the real stylesheets.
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

/** Opens the real Sheet at 1280 px, freezes sheet-pop at its first frame, clicks `d` px from the drawn top-left curve's centre
 *  along the diagonal (the curve is 29.44 px on screen at scale 0.92, so d below that is on the sheet), and says whether the
 *  sheet is still open. */
async function openAfterClickInsideCurve(d: number): Promise<boolean> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div id="root"></div></main></div></body></html>`);
    await page.addScriptTag({ content: await bundle() });
    await page.waitForTimeout(60);
    // The sheet is opening at once; hold its pop animation at time 0 (scale 0.92) before the 400 ms are up.
    const pt = await page.evaluate(() => {
      const dlg = document.querySelector("dialog.sheet") as HTMLDialogElement;
      for (const a of dlg.getAnimations()) {
        a.pause();
        a.currentTime = 0;
      }
      const r = dlg.getBoundingClientRect();
      const scale = r.width / dlg.offsetWidth;
      const k = parseFloat(getComputedStyle(dlg).borderTopLeftRadius) * scale; // the radius as drawn on screen
      return { left: r.left, top: r.top, k, scale };
    });
    expect(pt.scale, "the sheet is mid-pop, scaled down").toBeLessThan(0.95);
    const off = d / Math.SQRT2;
    await page.mouse.click(pt.left + pt.k - off, pt.top + pt.k - off);
    await page.waitForTimeout(200);
    return await page.evaluate(() => !!document.querySelector("dialog.sheet[open]"));
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary zg1: the sheet's rounded corner while it pops open", () => {
  it("control: a click well inside the drawn curve leaves it open", async () => {
    expect(await openAfterClickInsideCurve(20)).toBe(true);
  }, 90_000);

  it("a click 0.4 px inside the drawn curve (on the sheet) leaves it open", async () => {
    expect(await openAfterClickInsideCurve(29), "a click on the drawn sheet, inside its curve, closed it").toBe(true);
  }, 90_000);
});
