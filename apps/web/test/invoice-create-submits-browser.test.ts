// 1 Dec (Joshua's Edge, found live): pressing Create invoice showed "Waiting for your passkey" for ever and no passkey was
// asked for. The sheet switched to its waiting stage in the submit event's capture step, which removed the form before the
// page's own submit handler ran; the browser then logged "Form submission canceled because the form is not connected".
// Promise: pressing the sheet's Create button runs the page's submit handler exactly once.
//
// Real: the real NewInvoice (bundled by invoice-create-submits-bundle.cjs) in local headless Chromium, the button clicked
// as a person clicks it. Skipped (never passed) where that browser is not installed.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
  on(ev: "console", f: (m: { text(): string }) => void): void;
};
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> } };

const bundle = (): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile(process.execPath, [fileURLToPath(new URL("./invoice-create-submits-bundle.cjs", import.meta.url))], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60_000, env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" } }, (e: Error | null, out: string, err: string) =>
      e ? reject(new Error(`bundle failed: ${e.message} ${err.slice(0, 500)}`)) : resolve(out),
    ),
  );

describe.skipIf(!HAS_BROWSER)("Create invoice reaches the page's submit handler", () => {
  it("one press of Create runs the page's create once, and the browser never cancels the submission", async () => {
    const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
    const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const logs: string[] = [];
      page.on("console", (m) => logs.push(m.text()));
      await page.setContent(`<!doctype html><html><body><div id="root"></div></body></html>`);
      await page.addScriptTag({ content: await bundle() });
      await page.waitForTimeout(300);
      await page.click("button.iv-new");
      await page.waitForTimeout(300);
      await page.click("#create");
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => (window as unknown as { __created: number }).__created)).toBe(1);
      expect(logs.filter((t) => /not connected/.test(t))).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 90_000);
});
