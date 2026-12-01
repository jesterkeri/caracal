// Adversary v7 (2f69857): the slider the loader draws hands its open state and numbers over through a module-level
// `handover` (savings-tab.tsx), cleared only when a Savings-tab slider has taken it. If the person leaves the Savings
// tab while that loader slider is on screen, nobody clears it. Reachable: the payments read FAILS (the tabs show, the
// slider is drawn under the failure message), the person sets Tax to 20% there, switches to Earnings, the read later
// succeeds (Try again), and when they come back to Savings the slider is open with their old 20%.
//
// Spec: "Otherwise the slider behaves as on origin/main (closed until opened, showing the saved split, reset when the
// person leaves the Savings tab)"; win: "the slider shows ... numbers that are not the person's saved split".
// Real: the real MoneyPage, SavingsTab and SplitEditor, bundled with esbuild and run in Chromium. Faked: useMoney (a
// store the test flips). Same harness as adversary-v6-savings-slider-resets-on-load.test.ts. Needs the Chromium of the
// brief (read only); without it the suite is skipped, never passed.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);

type Page = {
  route(url: string, h: (r: { fulfill(o: { status: number; contentType: string; body: string }): Promise<void> }) => Promise<void>): Promise<void>;
  goto(url: string): Promise<unknown>;
  waitForSelector(s: string, o?: { timeout: number }): Promise<unknown>;
  evaluate<T>(f: () => T): Promise<T>;
  on(ev: string, f: (e: unknown) => void): void;
};
type Playwright = {
  chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> };
};

const WEB = fileURLToPath(new URL("..", import.meta.url));

const ENTRY = `
import { createRoot } from "react-dom/client";
import MoneyPage from "@/app/money/page";
createRoot(document.getElementById("root")).render(<MoneyPage />);
`;

// useMoney as a store: the test sets window.__money and calls window.__push().
const USE_MONEY = `
import { useSyncExternalStore } from "react";
const subs = new Set();
window.__push = () => subs.forEach((f) => f());
export const useMoney = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => window.__money, () => window.__money);
`;

async function bundle(): Promise<string> {
  const esbuild = createRequire(import.meta.url)("../../../node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild") as {
    build(o: unknown): Promise<{ outputFiles: { text: string }[] }>;
  };
  const r = await esbuild.build({
    stdin: { contents: ENTRY, resolveDir: WEB, loader: "tsx", sourcefile: "entry.tsx" },
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    tsconfig: `${WEB}/tsconfig.json`,
    define: { "process.env.NODE_ENV": '"production"' },
    banner: { js: "var process = { env: { NODE_ENV: 'production' } };" },
    loader: { ".css": "empty" },
    plugins: [
      {
        name: "fake-use-money",
        setup(b: { onResolve(f: { filter: RegExp }, cb: (a: unknown) => unknown): void; onLoad(f: { filter: RegExp; namespace: string }, cb: () => unknown): void }) {
          b.onResolve({ filter: /lib\/money\/use-money$/ }, () => ({ path: "use-money", namespace: "fake" }));
          b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: USE_MONEY, loader: "ts", resolveDir: WEB }));
        },
      },
    ],
  });
  return r.outputFiles[0]!.text;
}

describe.skipIf(!HAS_BROWSER)("adversary v7: a slider drawn under a failed payments read, then the Savings tab left", () => {
  it("is closed and shows the saved split when the person comes back to Savings", async () => {
    const m = await run();
    expect(m.beforeTax, "the person set Tax to 20% under the failure message").toBe("20");
    expect(m.afterOpen, "after leaving Savings and coming back, the slider is shut again").toBe("false");
    expect(m.afterTax, "and shows the saved 10%, not the abandoned 20%").toBe("10");
  }, 120_000);
});

async function run() {
  const js = await bundle();
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("http://caracal.test/**", async (r) => {
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        const W = "CWALLETV7SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        const rate = { rate: "1500.00", day: "2026-11-30" };
        const split = { kind: "read", loaded: { kind: "present", split: "CSPLITV7", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: W, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } };
        window.__earned = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITV7", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        window.__money = { who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: W }, split, earnings: { kind: "failed", message: "Your payments could not be read just now." }, plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } }, taxSeen: null, savePlans: () => true, retry: () => {} };
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto("http://caracal.test/money#savings");
    await page.waitForSelector("#split-btn", { timeout: 8_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}\nbody: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    });
    // The person opens the slider under the failure message and sets Tax to 20% (the keyboard slider).
    await page.evaluate(() => {
      (document.getElementById("split-btn") as HTMLElement).click();
    });
    await page.evaluate(() => {
      const el = document.querySelector("input.sl-tax") as HTMLInputElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(el, "20");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const read = () =>
      page.evaluate(() => ({
        open: document.getElementById("split-btn")?.getAttribute("aria-expanded") ?? "none",
        tax: (document.querySelector("input.sl-tax") as HTMLInputElement | null)?.value ?? "none",
      }));
    const before = await read();
    // They leave for Earnings (the failure message stays: it is not per tab), then the payments read succeeds.
    await page.evaluate(() => (document.getElementById("tab-earnings") as HTMLElement).click());
    await page.evaluate(() => {
      const w = window as unknown as { __money: Record<string, unknown>; __earned: unknown; __push: () => void };
      w.__money = { ...w.__money, earnings: w.__earned };
      w.__push();
    });
    await page.waitForSelector("#tab-earnings[aria-selected=true]", { timeout: 20_000 });
    await page.evaluate(() => (document.getElementById("tab-savings") as HTMLElement).click());
    await page.waitForSelector("#split-btn", { timeout: 8_000 });
    const after = await read();
    if (errors.length) throw new Error(errors.join("\n"));
    return { beforeOpen: before.open, beforeTax: before.tax, afterOpen: after.open, afterTax: after.tax };
  } finally {
    await browser.close();
  }
}
