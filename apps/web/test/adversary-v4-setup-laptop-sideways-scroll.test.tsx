// Adversary v4 (9ec501e): a setup step (?setup=1) on a window from 1024 px to about 1190 px wide scrolls sideways.
// On a laptop the setup frame moves the page right of the step panel: `html:has(.setup-foot) .shell > main.page
// { margin-left: calc(var(--setup-panel) + 2rem) }` (app/globals.css), but `.page` is `width: 100%` with
// `max-width: 36rem`, so the column is its full 36rem wide after that margin: 248px rail + (28vw + 2rem) + 576px ends
// past the window until about 1190 px (Chromium at 1024 px: document scrollWidth 1143, main from x=567 to x=1143; at
// 1100 px: 1164). The Next button's dock and the page's right edge are then off screen, and the page scrolls sideways.
// The brief: "Setup mode (?setup=1 on /split, /wallet, /tax) fills the screen with no bare band and its Back/Next stay usable,
// at every width from 320 to 1440 px". (The same on /wallet and /tax: it is the shared frame.)
//
// Real: SplitPage to static markup (its own SetupBar; the setup address) laid out in Chromium with the real stylesheets
// (globals.css, design/tokens, app, bridge), inside the design's .shell next to a rail. Faked: React's useState/useEffect
// and useSyncExternalStore (the page's state is a split already read; the address says ?setup=1), the window.
// Needs the Chromium of the brief (read only); where it is not installed the suite is skipped, never passed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { WALLET } from "./relay-fixtures";

afterEach(() => {
  vi.doUnmock("react");
  vi.resetModules();
  vi.unstubAllGlobals();
});

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css"].map(css).join("\n");
const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
const present = {
  kind: "present",
  split: splitAddressFor(WALLET),
  ledger: 100,
  pots: { tax: BigInt(10_000), goal: BigInt(15_000), spend: BigInt(75_000) },
  config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 1500 },
};
// The rail the app draws beside every page (components/app-nav.tsx), reduced to its box.
const RAIL = `<aside class="sidebar" aria-label="Main"><nav class="side-nav"><a class="side-link sl">Home</a><a class="side-link sl">Money</a></nav></aside>`;

async function setupPageHtml(): Promise<string> {
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    const states = [{ kind: "ready", wallet: WALLET, loaded: present }, undefined, {}, { id: "A", email: "a@x.ng" }];
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const at = i++;
        const v = at < states.length && states[at] !== undefined ? states[at] : typeof init === "function" ? (init as () => unknown)() : init;
        return [v, () => {}];
      },
      useEffect: () => {},
      useSyncExternalStore: () => true,
    };
  });
  vi.stubGlobal("window", { location: { search: "?setup=1", replace() {}, origin: "https://caracal.test" }, localStorage: { getItem: () => null } });
  const mod = await import("../src/app/split/page");
  return renderToStaticMarkup(mod.default());
}

async function measure(width: number) {
  const html = await setupPageHtml();
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT);
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light"><head><meta name="viewport" content="width=device-width"><style>${SHEETS}</style></head><body><div class="shell">${RAIL}${html}</div></body></html>`);
    return (await page.evaluate(() => ({
      vw: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      next: !!document.querySelector(".setup-next"),
    }))) as { vw: number; scrollWidth: number; next: boolean };
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary v4: a setup step fits a laptop window", () => {
  it("control: at 360 px and at 1280 px the page is no wider than the window and the dock's Next is drawn", async () => {
    for (const w of [360, 1280]) {
      const m = await measure(w);
      expect(m.next).toBe(true);
      expect(m.scrollWidth, `at ${w}px`).toBeLessThanOrEqual(m.vw);
    }
  }, 60_000);

  it("at 1024 px, 1100 px and 1180 px the setup step does not scroll sideways", async () => {
    for (const w of [1024, 1100, 1180]) {
      const m = await measure(w);
      expect(m.scrollWidth, `at ${w}px`).toBeLessThanOrEqual(m.vw);
    }
  }, 60_000);
});
