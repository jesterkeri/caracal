// Adversary v8 (a4e4a32): Money's Try again throws the slider away. When the payments read fails the Savings slider is
// drawn under the failure message (money/page.tsx `splitAlone`), and the person can open it and set a split there. Try
// again is use-money.ts `retry`, which sets the split read back to "loading" as well as the payments: with no split read,
// Money has no config, so `splitAlone` is null and the slider the person is using vanishes. When the split is read again
// a brand new slider is drawn, shut, on the saved split (the loader slider's record was cleared when the old one left).
//
// Spec: "a slider the person is using keeps its open state and their numbers when the rest of the page finishes
// loading"; win: "a person who wants to change their split ... loses what they set on the slider".
// Real: the real MoneyPage, SavingsTab and SplitEditor, bundled with esbuild and run in Chromium. Faked: useMoney (a
// store the test flips); its `retry` makes the same two state changes as the real hook's (use-money.ts `retry`: split
// loading, earnings loading), then the reads come back in the real order (the split first, then the payments).
// Same harness as adversary-v7-handover-survives-tab-leave.test.ts. Needs the Chromium of the brief (read only); without
// it the suite is skipped, never passed.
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
  waitForTimeout(ms: number): Promise<void>;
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

describe.skipIf(!HAS_BROWSER)("adversary v8: a slider set under a failed payments read, then Try again", () => {
  it("is still open with the numbers the person set once the reads come back", async () => {
    const m = await run();
    expect(m.beforeOpen, "the person opened the slider under the failure message").toBe("true");
    expect(m.beforeTax, "and set Tax to 20%").toBe("20");
    expect(m.afterOpen, "after Try again and the reads returning, the slider they were using is shut").toBe("true");
    expect(m.afterTax, "and the 20% they set is gone").toBe("20");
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
        const W = "CWALLETV8SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        const rate = { rate: "1500.00", day: "2026-11-30" };
        const split = { kind: "read", loaded: { kind: "present", split: "CSPLITV8", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: W, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } };
        window.__split = split;
        window.__earned = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITV8", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        // retry: the same state changes as use-money.ts retry. Changed by the caller with the fix (disclosed): the hook now
        // keeps a split already read (present) while it reads again, so this fake does the same; the assertions are unchanged.
        const retry = () => { const now = window.__money.split; window.__money = { ...window.__money, split: now.kind === "read" && now.loaded.kind === "present" ? now : { kind: "loading" }, earnings: { kind: "loading" } }; };
        window.__money = { who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: W }, split, earnings: { kind: "failed", message: "Your payments could not be read just now." }, plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } }, taxSeen: null, savePlans: () => true, retry };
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
    // They press Try again (the page's own button), then the reads come back: the split first, then the payments.
    await page.evaluate(() => {
      const w = window as unknown as { __push: () => void };
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLElement;
      btn.click();
      w.__push();
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const w = window as unknown as { __money: Record<string, unknown>; __split: unknown; __push: () => void };
      w.__money = { ...w.__money, split: w.__split };
      w.__push();
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const w = window as unknown as { __money: Record<string, unknown>; __earned: unknown; __push: () => void };
      w.__money = { ...w.__money, earnings: w.__earned };
      w.__push();
    });
    await page.waitForSelector("#tab-savings", { timeout: 20_000 });
    await page.waitForSelector("#split-btn", { timeout: 8_000 });
    const after = await read();
    if (errors.length) throw new Error(errors.join("\n"));
    return { beforeOpen: before.open, beforeTax: before.tax, afterOpen: after.open, afterTax: after.tax };
  } finally {
    await browser.close();
  }
}
