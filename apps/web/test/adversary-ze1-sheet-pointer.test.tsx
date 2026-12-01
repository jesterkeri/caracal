// Adversary ze1: the Sheet's own rules for what closes it, held against real pointer and keyboard input in headless Chromium.
//
// Promise (brief, component 3): "a click or tap outside the sheet's box closes it. A click anywhere inside its box never closes
// it. Pressing a button inside it with the keyboard never closes it unless that button is the close button. Escape closes it."
// ui.tsx Sheet reads a click as "outside" when e.target is the dialog, and as "a keyboard click" when clientX and clientY are
// both 0. Two inputs it gets wrong:
//   - a click really at the page's top-left corner (0, 0) is outside the box but is taken for a keyboard click;
//   - a drag that starts on the sheet's text field and is released over the dimmed page (selecting text, overshooting the box)
//     makes the browser fire its click on the common ancestor, the dialog, at a point outside its box: the sheet closes
//     from a gesture that began inside it.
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

type Pt = { input: [number, number]; ok: boolean };
type Page = {
  setContent(h: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T>(f: () => T): Promise<T>;
  focus(sel: string): Promise<void>;
  keyboard: { press(k: string): Promise<void> };
  mouse: { click(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> };
};
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> } };

let script: Promise<string> | null = null;
const bundle = (): Promise<string> =>
  (script ??= new Promise((resolve, reject) =>
    execFile(process.execPath, [fileURLToPath(new URL("./adversary-ze1-bundle.cjs", import.meta.url))], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60_000, env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } }, (e: Error | null, out: string, err: string) =>
      e ? reject(new Error(`bundle failed: ${e.message} ${err.slice(0, 500)}`)) : resolve(out),
    ),
  ));

/** Opens the real Sheet at 1280 px, runs `act`, and says whether the sheet is still open afterwards. */
async function stillOpen(act: (page: Page, pt: Pt) => Promise<void>): Promise<boolean> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div id="root"></div></main></div></body></html>`);
    await page.addScriptTag({ content: await bundle() });
    await page.waitForTimeout(700);
    const pt = await page.evaluate(() => {
      const d = document.querySelector("dialog.sheet") as HTMLDialogElement;
      const r = (document.getElementById("text") as HTMLElement).getBoundingClientRect();
      const dr = d.getBoundingClientRect();
      return { ok: d.open && dr.left > 20 && dr.top > 20, input: [r.left + 20, r.top + r.height / 2] as [number, number] };
    });
    expect(pt.ok, "the sheet opened away from the page corner").toBe(true);
    await act(page, pt);
    await page.waitForTimeout(200);
    return await page.evaluate(() => !!document.querySelector("dialog.sheet[open]"));
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary ze1: what closes the Sheet", () => {
  it("control: a click on the dimmed page outside the sheet closes it", async () => {
    expect(await stillOpen((p) => p.mouse.click(30, 450))).toBe(false);
  }, 90_000);

  it("control: Escape closes it", async () => {
    expect(await stillOpen((p) => p.keyboard.press("Escape"))).toBe(false);
  }, 90_000);

  it("control: Enter on a button inside it that is not the close button leaves it open", async () => {
    expect(
      await stillOpen(async (p) => {
        await p.focus("#other");
        await p.keyboard.press("Enter");
      }),
    ).toBe(true);
  }, 90_000);

  it("a click at the page's top-left corner, outside the sheet's box, closes it", async () => {
    expect(await stillOpen((p) => p.mouse.click(0, 0)), "a click outside the box at (0, 0) was taken for a keyboard click").toBe(false);
  }, 90_000);

  it("a drag from the sheet's text field released over the page outside the box leaves it open", async () => {
    expect(
      await stillOpen(async (p, pt) => {
        await p.mouse.move(pt.input[0], pt.input[1]);
        await p.mouse.down();
        await p.mouse.move(30, 450);
        await p.mouse.up();
      }),
      "a gesture that began inside the sheet closed it",
    ).toBe(true);
  }, 90_000);
});
