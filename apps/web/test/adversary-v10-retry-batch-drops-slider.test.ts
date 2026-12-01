// Adversary v10 (244089e): Try again, with the split changed on the chain, drops the open slider when the payments
// arrive in the same render as the new split. Money draws the slider under "This did not load" and hands its open
// state and numbers to the Savings tab's slider through a module-level record (savings-tab.tsx `handover`), keyed by the
// saved split it was drawn for (`handover.from`). The real useMoney reads the split, calls setSplit, then
// `await earning` and calls setEarnings (use-money.ts). When the payments answer before the chain read does (a
// cached or fast payments service), `await earning` is already settled, so React 18 batches both updates into ONE
// render: the loader slider never renders on the new split, `handover.from` is still the OLD split, and the Savings
// tab's new slider finds `from !== saved`, takes nothing, and starts shut on the new saved split. Nothing the person
// opened or set survives.
//
// Spec: "a slider the person is using keeps its open state and their numbers when the rest of the page finishes
// loading, including after Try again" and "numbers the person set themselves" stay theirs; win: "loses what they set
// on the slider".
// Real: MoneyPage, SavingsTab, SplitEditor and the REAL useMoney hook (use-money.ts), bundled with esbuild and run in
// Chromium; the payments request is answered by the page's own fetch route. Faked: the wallet restore, the kit, the
// sign-in client, and loadSplit (the chain read, the only thing of lib/split/actions the page's bundle uses: it answers window.__chain after a delay), as in
// adversary-v9-try-again-stale-slider.test.ts.
// Needs the Chromium of the brief (read only); without it the suite is skipped, never passed.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
const WEB = fileURLToPath(new URL("..", import.meta.url));

type Page = {
  route(url: string, h: (r: { request(): { method(): string; url(): string }; fulfill(o: { status: number; contentType: string; body: string }): Promise<void> }) => Promise<void>): Promise<void>;
  goto(url: string): Promise<unknown>;
  waitForSelector(s: string, o?: { timeout: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T>(f: () => T): Promise<T>;
  click(s: string): Promise<void>;
  on(ev: string, f: (e: unknown) => void): void;
};
type Playwright = {
  chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> };
};

const ENTRY = `
import { createRoot } from "react-dom/client";
import MoneyPage from "@/app/money/page";
createRoot(document.getElementById("root")).render(<MoneyPage />);
`;

const FAKES: Record<string, string> = {
  "supabase-env": `export const supabaseEnvOrNull = () => ({ url: "https://x.test", key: "k" });`,
  "supabase-client": `export const supabaseBrowser = () => ({ auth: {} });`,
  account: `export const followAccount = () => () => {};`,
  restore: `export const restoreWallet = async (d) => { const account = { id: "u1", email: "a@example.com" }; d.onAccount && d.onAccount(account); return { kind: "wallet", account, wallet: window.__wallet }; };`,
  kit: `export const HTTPS_RPC_REQUIRED = "https"; export const getKit = async () => ({ rpc: {} });`,
  // Only the chain read is needed by the Money page's bundle.
  actions: `export const loadSplit = async () => { await new Promise((r) => setTimeout(r, window.__chainDelay)); return window.__chain; };`,
};
const FILTERS: [RegExp, string][] = [
  [/lib\/supabase\/env$/, "supabase-env"],
  [/lib\/supabase\/client$/, "supabase-client"],
  [/lib\/auth\/account$/, "account"],
  [/lib\/split\/restore$/, "restore"],
  [/lib\/stellar\/kit$/, "kit"],
  [/lib\/split\/actions$/, "actions"],
];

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
        name: "fakes",
        setup(b: { onResolve(f: { filter: RegExp }, cb: (a: { path: string; importer: string }) => unknown): void; onLoad(f: { filter: RegExp; namespace: string }, cb: (a: { path: string }) => unknown): void }) {
          for (const [filter, name] of FILTERS) b.onResolve({ filter }, (a) => (a.importer.includes("fakes:") ? undefined : { path: name, namespace: "fake" }));
          b.onLoad({ filter: /.*/, namespace: "fake" }, (a) => ({ contents: FAKES[a.path]!, loader: "ts", resolveDir: WEB }));
        },
      },
    ],
  });
  return r.outputFiles[0]!.text;
}

describe.skipIf(!HAS_BROWSER)("adversary v10: Try again where the split changed and the payments answer in the same render", () => {
  it("keeps the slider open on the new saved split", async () => {
    const m = await run();
    expect(m.before, "control: the person opened the slider on the saved Tax 10%").toEqual({ open: true, tax: "10" });
    expect(m.afterRetry.tax, "the split was read as 15/25 on the chain").toBe("15");
    expect(m.afterRetry.open, "the slider the person opened is still open once the payments arrive with the new split").toBe(true);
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
    let payments = 0;
    await page.route("http://caracal.test/**", async (r) => {
      const url = r.request().url();
      if (url.endsWith("/money/earnings")) {
        payments++;
        // The first answer fails, the second (after Try again) is read at once.
        const body =
          payments === 1
            ? { status: 500, json: { error: "Your payments could not be read just now." } }
            : { status: 200, json: { status: "ok", splitContract: "CSPLITV10", payments: [], today: { rate: "1500.00", day: "2026-11-30" }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        return r.fulfill({ status: body.status, contentType: "application/json", body: JSON.stringify(body.json) });
      }
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        window.__wallet = "CWALLETV10SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        const chain = (tax, goal, ledger) => ({ kind: "present", split: "CSPLITV10", ledger, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: window.__wallet, token: "CUSDC", taxBps: tax, goalBps: goal } });
        window.__chain = chain(1000, 2000, 100);
        window.__chainDelay = 0;
        window.__changed = () => { window.__chain = chain(1500, 2500, 101); window.__chainDelay = 400; };
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto("http://caracal.test/money#savings");
    await page.waitForSelector("#split-btn", { timeout: 15_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}\nbody: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    });
    const read = () =>
      page.evaluate(() => ({
        open: document.getElementById("split")?.classList.contains("open") ?? null,
        tax: (document.querySelector("input.sl-tax") as HTMLInputElement | null)?.value ?? "none",
      }));
    await page.click("#split-btn");
    await page.waitForTimeout(200);
    const before = await read();
    // Another tab changes the split on the chain; the person presses Try again. The payments service answers at once,
    // the chain read takes 400 ms: the real hook then sets the split and the payments in the same tick.
    await page.evaluate(() => {
      (window as unknown as { __changed: () => void }).__changed();
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLElement;
      btn.click();
    });
    await page.waitForSelector("#tab-savings", { timeout: 20_000 });
    await page.waitForSelector("#split-btn", { timeout: 8_000 });
    await page.waitForTimeout(300);
    const afterRetry = await read();
    if (errors.length) throw new Error(errors.join("\n"));
    return { before, afterRetry };
  } finally {
    await browser.close();
  }
}
