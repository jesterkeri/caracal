// Adversary u4 (e82a5e1): the rail's approved Caracal mark is coloured `.brand-mark { color: var(--color-green-text) }`
// (globals.css). In the LIGHT theme --color-green-text is #17613f ("green text on white"), but the laptop rail is a dark
// panel (app.css `.sidebar { background: var(--color-panel) }`, #0a0a0a in light), so the mark is dark green on near black.
//
// Spec: "Logo: the rail shows the approved Caracal mark (components/caracal-mark.tsx), readable in light and dark."
// Real: AppNav (rail markup) with the stylesheets the app loads, laid out in Chromium at 1280 px; the mark's computed colour
// against the rail's panel colour (the darkest, so best case, stop of the rail's gradient). Faked: the router path.
// Control: the dark theme's mark and Home's head mark on the light page. The 3:1 line is WCAG 1.4.11 for a graphic.
// Skipped where the Chromium of the brief is not installed (as the p26 test).
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AppNav from "../src/components/app-nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css"].map(css).join("\n");
const html = renderToStaticMarkup(
  <div className="shell">
    <AppNav />
    <a className="head-mark" href="/home">
      <svg className="mark brand-mark" viewBox="0 0 10 10">
        <path d="M0 0h10v10z" />
      </svg>
    </a>
  </div>,
);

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

async function colours(theme: "light" | "dark") {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="${theme}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body>${html}</body></html>`);
    return await page.evaluate(() => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const root = getComputedStyle(document.documentElement);
      const panel = document.createElement("i");
      panel.style.color = root.getPropertyValue("--color-panel").trim();
      document.body.appendChild(panel);
      const surface = document.createElement("i");
      surface.style.color = root.getPropertyValue("--color-surface").trim();
      document.body.appendChild(surface);
      const side = document.querySelector(".sidebar .brand-mark")!;
      const head = document.querySelector(".head-mark .brand-mark")!;
      return {
        railShown: getComputedStyle(document.querySelector(".sidebar")!).display !== "none",
        // Corrected by the main session (disclosed to Codex): the rail's own computed background laid over the body's, not
        // --color-panel. Since the v24 rail (app.css) the light rail is rgba(255,255,255,0.62) on the white page, not the panel.
        rail: { mark: rgb(getComputedStyle(side).color), bg: (() => {
          const all = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
          const [r, g, b, a = 1] = all(getComputedStyle(document.querySelector(".sidebar")!).backgroundColor);
          const under = rgb(getComputedStyle(document.body).backgroundColor);
          return [r!, g!, b!].map((v, i) => v * a + under[i]! * (1 - a));
        })() },
        head: { mark: rgb(getComputedStyle(head).color), bg: rgb(getComputedStyle(surface).color) },
      };
    });
  } finally {
    await browser.close();
  }
}

const lum = ([r, g, b]: number[]) => {
  const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe.skipIf(!HAS_BROWSER)("the Caracal mark in the rail is readable in light and dark", () => {
  it("control: dark theme rail mark, and the light page's head mark, are at least 3:1", async () => {
    const dark = await colours("dark");
    const light = await colours("light");
    expect(dark.railShown).toBe(true);
    expect(contrast(dark.rail.mark, dark.rail.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(light.head.mark, light.head.bg)).toBeGreaterThanOrEqual(3);
  }, 60_000);
  it("the light theme's rail mark is at least 3:1 against the rail", async () => {
    const light = await colours("light");
    expect(light.railShown).toBe(true);
    expect(contrast(light.rail.mark, light.rail.bg)).toBeGreaterThanOrEqual(3);
  }, 60_000);
});
