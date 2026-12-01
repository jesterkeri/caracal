// Adversary v5 (77745bf): /money#split opens the split slider "as soon as the split is read, whatever else on Money is
// loading". While the payments are still read, Money draws the slider from `splitAlone` (a SplitEditor under the loader).
// When the payments arrive, the body becomes <SavingsTab>, which draws its own SplitEditor at another place in the tree, so
// React unmounts the slider the person is holding and mounts a new one. The new one decides `open` from the address bar,
// and the first one already rewrote #split to #savings, so it comes up CLOSED (and the drag, kept in its state, is gone).
// The person who followed "Change your split" has the slider shut under their hand when the payments land.
//
// Spec: "/money#split opens Savings with the slider open and scrolled to, as soon as the split is read from the chain,
// whatever else on Money is loading, failed or damaged"; "only the slider is needed for changing split".
// Real: the real MoneyPage, SavingsTab and SplitEditor, bundled with esbuild and run in Chromium at
// http://caracal.test/money#split. Faked: the useMoney hook (a store the test flips from "payments loading" to "payments
// read"). Needs the Chromium of the brief (read only); without it the suite is skipped, never passed.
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

describe.skipIf(!HAS_BROWSER)("adversary v5: the slider opened by /money#split stays open when the payments arrive", () => {
  it("control: with the payments already read, #split opens the slider", async () => {
    const m = await run(false);
    expect(m.before).toBe("true");
  }, 120_000);

  it("the slider that was open while the payments loaded is still open once they are read", async () => {
    const m = await run(true);
    expect(m.before, "while the payments load, the slider is open").toBe("true");
    expect(m.after, "after the payments arrive, the slider the person was using has shut").toBe("true");
  }, 120_000);
});

/** Opens /money#split. `late`: the split is read first and the payments after; else both are read at once. */
async function run(late: boolean) {
  const js = await bundle();
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("http://caracal.test/**", async (r) => {
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        const W = "CWALLETV5SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        const rate = { rate: "1500.00", day: "2026-11-30" };
        const split = { kind: "read", loaded: { kind: "present", split: "CSPLITV5", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: W, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } };
        const earned = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITV5", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        window.__split = split; window.__earned = earned;
        window.__money = { who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: W }, split: ${late ? "split" : "split"}, earnings: ${late ? '{ kind: "loading" }' : "earned"}, plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } }, taxSeen: null, savePlans: () => true, retry: () => {} };
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto("http://caracal.test/money#split");
    await page.waitForSelector("#split-btn", { timeout: 8_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}\nbody: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    });
    const before = await page.evaluate(() => document.getElementById("split-btn")!.getAttribute("aria-expanded") ?? "none");
    if (late) {
      await page.evaluate(() => {
        const w = window as unknown as { __money: Record<string, unknown>; __earned: unknown; __push: () => void };
        w.__money = { ...w.__money, earnings: w.__earned };
        w.__push();
      });
      await page.waitForSelector("#tab-savings", { timeout: 20_000 });
    }
    const after = await page.evaluate(() => document.getElementById("split-btn")?.getAttribute("aria-expanded") ?? "none");
    if (errors.length) throw new Error(errors.join("\n"));
    return { before, after };
  } finally {
    await browser.close();
  }
}
