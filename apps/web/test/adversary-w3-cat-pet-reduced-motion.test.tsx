// Adversary w3 (10237be): a tap on the mascot still wiggles it under prefers-reduced-motion.
//
// Promise (brief spec B): "Under prefers-reduced-motion it does not move (four pets give a held blink only)."
// cat-life.tsx adds the `pet` class on every tap whatever the motion preference (restart(cat, "pet")); app.css then says
//   .cat.pet .cat-head-g { animation: cat-pet 800ms ... !important }            (specificity 0,3,0)
// while the reduced-motion block says
//   .cat *, .cat-paws { animation: none !important }                            (specificity 0,1,0)
// Both are !important, so the more specific pet rule wins and the head wiggles (rotate and lift) for 800 ms.
//
// Real: the real PeekingCat markup, the real stylesheets, local headless Chromium with reduced motion emulated; the pet
// class is added the way CatLife adds it. Skipped (never passed) where that browser is not installed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PeekingCat } from "../src/components/design/parts";

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
type Page = { setContent(h: string): Promise<void>; evaluate<T>(f: () => T): Promise<T>; emulateMedia(o: { reducedMotion: "reduce" | "no-preference" }): Promise<void> };
type Playwright = {
  chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> };
};

/** The head's animation once the cat is petted (class `pet`, as CatLife adds it), with the given motion preference. */
async function petted(reducedMotion: "reduce" | "no-preference"): Promise<string> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.emulateMedia({ reducedMotion });
    const cat = renderToStaticMarkup(PeekingCat({ part: "morning" }) as never);
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><style>${SHEETS}</style></head><body><div class="shell"><main class="main"><div class="hero-wrap">${cat}</div></main></div></body></html>`);
    return await page.evaluate(() => {
      const c = document.querySelector(".cat") as HTMLElement;
      c.classList.add("pet");
      return getComputedStyle(c.querySelector(".cat-head-g") as Element).animationName;
    });
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary w3: petting the mascot", () => {
  it("control: with no motion preference a pet plays the wiggle", async () => {
    expect(await petted("no-preference")).toBe("cat-pet");
  }, 60_000);

  it("under prefers-reduced-motion a pet does not move the head", async () => {
    expect(await petted("reduce")).toBe("none");
  }, 60_000);
});
