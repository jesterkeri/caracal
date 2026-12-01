// Adversary v11 (3ef0dfe): in a browser that refuses history.replaceState, the Savings slider that /money#split opened
// opens again each time the person returns to the Savings tab, because the slider's open state is read from the address
// (savings-tab.tsx SplitEditor: `useState(() => window.location.hash === "#split" || ...)`), and #split is only ever
// replaced by #savings through replaceState (SplitEditor's `here`, and Money's `go`). The author already treats a
// refusing browser as real (4744c53: "the slider's scroll on /money#split survives a browser that refuses replaceState",
// and the try/catch in `here` and in `go`); the scroll was made once-only with `scrolledToSplit`, but the open state was not.
// A browser refuses replaceState in a sandboxed frame, or in Safari after 100 calls in 30 seconds (SecurityError).
//
// Spec: "Otherwise the slider behaves as on origin/main (closed until opened, showing the saved split, reset when the
// person leaves the Savings tab)." On origin/main there is no #split: the slider is closed after leaving and returning.
// Sequence: open /money#split (slider opens), the person closes it, goes to Earnings, comes back to Savings.
// Real: MoneyPage, SavingsTab, SplitEditor and the REAL useMoney hook, bundled with esbuild and run in Chromium, as in
// adversary-v10-retry-batch-drops-slider.test.ts. Faked: the wallet restore, the kit, the sign-in client, loadSplit, and
// history.replaceState (it throws a SecurityError, which is what a refusing browser does).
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
  addInitScript(f: () => void): Promise<void>;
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

describe.skipIf(!HAS_BROWSER)("adversary v11: a browser that refuses replaceState and the Savings slider", () => {
  it("a slider the person closed stays closed after they leave the Savings tab and come back", async () => {
    const m = await run();
    expect(m.opened, "control: /money#split opened the slider on the saved Tax 10%").toEqual({ open: true, tax: "10", hash: "#split" });
    expect(m.closed.open, "control: the person closed it").toBe(false);
    expect(m.back.open, "after Earnings and back to Savings the slider is closed again, as on origin/main").toBe(false);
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
    await page.addInitScript(() => {
      history.replaceState = () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      };
    });
    await page.route("http://caracal.test/**", async (r) => {
      const url = r.request().url();
      if (url.endsWith("/money/earnings")) {
        const json = { status: "ok", splitContract: "CSPLITV11", payments: [], today: { rate: "1500.00", day: "2026-11-30" }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true };
        return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(json) });
      }
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        window.__wallet = "CWALLETV11SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        window.__chain = { kind: "present", split: "CSPLITV11", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: window.__wallet, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };
        window.__chainDelay = 0;
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto("http://caracal.test/money#split");
    await page.waitForSelector("#tab-savings", { timeout: 15_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}\nbody: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    });
    await page.waitForSelector("#split-btn", { timeout: 8_000 });
    await page.waitForTimeout(300);
    const read = () =>
      page.evaluate(() => ({
        open: document.getElementById("split")?.classList.contains("open") ?? null,
        tax: (document.querySelector("input.sl-tax") as HTMLInputElement | null)?.value ?? "none",
        hash: location.hash,
      }));
    const opened = await read();
    await page.click("#split-btn");
    await page.waitForTimeout(200);
    const closed = await read();
    await page.evaluate(() => (document.getElementById("tab-earnings") as HTMLElement).click());
    await page.waitForTimeout(200);
    await page.evaluate(() => (document.getElementById("tab-savings") as HTMLElement).click());
    await page.waitForSelector("#split-btn", { timeout: 8_000 });
    await page.waitForTimeout(300);
    const back = await read();
    if (errors.length) throw new Error(errors.join("\n"));
    return { opened, closed, back };
  } finally {
    await browser.close();
  }
}
