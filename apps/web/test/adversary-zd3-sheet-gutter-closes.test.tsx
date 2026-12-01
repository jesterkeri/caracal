// Adversary zd3 (d2e27ec): a tap on the visible sheet's own side margin closes the Receive money sheet.
//
// Promise (brief spec A): the sheet is "visible and usable at every width". ui.tsx Sheet closes on
//   onClick={(e) => { if (e.target === ref.current) onClose(); }}   ("a click on the backdrop")
// but the <dialog> is itself the white sheet and keeps its own padding (app.css .sheet: padding 8px 20px 22px on a phone,
// 24px on a laptop; the content .sheet-in sits inside it). A click on that padding is on the dialog element, so it is read as
// a click on the backdrop: a thumb landing in the 20 px margin beside the content closes the sheet (and with it anything typed).
//
// Real: the real ReceiveMoney and Sheet, bundled with Vite and run in local headless Chromium with the real stylesheets;
// the sheet is opened by pressing the real "Receive money" button and clicked with real mouse events. Skipped (never passed)
// where that browser is not installed.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/app/home/receive.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);

type Page = {
  setContent(h: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  click(sel: string): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T>(f: () => T): Promise<T>;
  mouse: { click(x: number, y: number): Promise<void> };
};
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> } };

/** The real ReceiveMoney (and so the real Sheet), mounted by react-dom/client, as one browser script (built by the .cjs helper). */
let script: Promise<string> | null = null;
const bundle = (): Promise<string> =>
  (script ??= new Promise((resolve, reject) =>
    execFile(process.execPath, [fileURLToPath(new URL("./adversary-zd3-bundle.cjs", import.meta.url)), "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60_000, env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } }, (e: Error | null, out: string, err: string) =>
      e ? reject(new Error(`bundle failed: ${e.message} ${err.slice(0, 500)}`)) : resolve(out),
    ),
  ));

/** Opens the sheet with its own button, clicks `where` (a point computed from the sheet's boxes), and says whether it is still open. */
async function clickAndSee(width: number, where: "gutter" | "content" | "backdrop"): Promise<boolean> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div id="root"></div></main></div></body></html>`);
    await page.addScriptTag({ content: await bundle() });
    await page.click("button.btn-primary");
    await page.waitForTimeout(700);
    const pt = await page.evaluate(() => {
      const d = document.querySelector("dialog.sheet") as HTMLDialogElement;
      const dr = d.getBoundingClientRect();
      const ir = (d.querySelector(".sheet-in") as HTMLElement).getBoundingClientRect();
      return { open: d.open, gutter: [dr.left + (ir.left - dr.left) / 2, (dr.top + dr.bottom) / 2], content: [(ir.left + ir.right) / 2, ir.top + 30], backdrop: [dr.left / 2 + 1, 5] };
    });
    expect(pt.open).toBe(true);
    const [x, y] = pt[where];
    await page.mouse.click(x, y);
    await page.waitForTimeout(200);
    return await page.evaluate(() => !!document.querySelector("dialog.sheet"));
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary zd3: clicking inside the Receive money sheet", () => {
  it("control: a click on the dimmed page outside the sheet closes it", async () => {
    expect(await clickAndSee(1280, "backdrop")).toBe(false);
  }, 90_000);

  it("control: a click on the sheet's content leaves it open", async () => {
    expect(await clickAndSee(1280, "content")).toBe(true);
  }, 90_000);

  it.each([390, 1280])("at %i px a click on the sheet's own margin, inside its white box, leaves it open", async (w) => {
    expect(await clickAndSee(w, "gutter"), "the sheet was closed by a click inside its own white box, beside its content").toBe(true);
  }, 90_000);
});
