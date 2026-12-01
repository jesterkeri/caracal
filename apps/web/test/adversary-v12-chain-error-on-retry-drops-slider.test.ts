// Adversary v12 (18211c4): a Try again whose chain read fails takes the slider away with the numbers the person set on
// it. Money keeps the slider through Try again only while the split read stays "present" (use-money.ts retry keeps
// `now.loaded.kind === "present"`); when the retried chain read then answers with an error, `split` becomes
// {read, error}, `config` is null, Money draws no slider (page.tsx splitAlone) and the loader slider unmounts, clearing
// the handover record (savings-tab.tsx `here(null)`). The next Try again reads the split fine and draws a new slider
// from the saved numbers: what the person set is gone and the slider is shut.
//
// Spec: "The slider never loses what the person set on it while Money moves between loading, failed, retried (Try again)
// and loaded." Win: "What the person set on the slider is lost, replaced, or silently changed without their action."
// Real: MoneyPage, SavingsTab, SplitEditor and the REAL useMoney hook (use-money.ts), bundled with esbuild and run in
// Chromium; the payments request is answered by the page's own fetch route. Faked: the wallet restore, the kit, the
// sign-in client, and loadSplit (the chain read, the only thing of lib/split/actions the page's bundle uses: it answers
// window.__chain after a delay), as in adversary-v10-retry-batch-drops-slider.test.ts.
// Needs the Chromium of the brief (read only); without it the suite is skipped, never passed.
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


describe.skipIf(!HAS_BROWSER)("adversary v12: a Try again whose chain read fails, then one that succeeds", () => {
  it("keeps the numbers the person set on the slider", async () => {
    const m = await run();
    expect(m.before, "control: the person opened the slider and set Tax to 25%").toEqual({ open: true, tax: "25" });
    // Changed controls (disclosed, fix 1 Dec): on 18211c4 they checked that the failed read replaced the slider with "could
    // not read the network". The fix keeps the split already read when a Try again's chain read fails, so that state is
    // gone; the controls now check the failed read did not take the slider away. The two assertions below are unchanged.
    expect(m.failed.slider, "after the failed chain read the slider is still on screen").toBe(true);
    expect(m.recovered.tax, "the chain read now answers the saved Tax 10%; the person's 25% is theirs").toBe("25");
    expect(m.recovered.open, "the slider the person opened is still open").toBe(true);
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
        // The first answer fails (so Money shows "This did not load" with the slider), every later one is read at once.
        const body =
          payments === 1
            ? { status: 500, json: { error: "Your payments could not be read just now." } }
            : { status: 200, json: { status: "ok", splitContract: "CSPLITV12", payments: [], today: { rate: "1500.00", day: "2026-11-30" }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        return r.fulfill({ status: body.status, contentType: "application/json", body: JSON.stringify(body.json) });
      }
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        window.__wallet = "CWALLETV12SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        window.__present = { kind: "present", split: "CSPLITV12", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: window.__wallet, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };
        window.__chain = window.__present;
        window.__chainDelay = 0;
        window.__chainFails = () => { window.__chain = { kind: "error", split: "", message: "Caracal could not read the network: RPC down" }; };
        window.__chainBack = () => { window.__chain = window.__present; };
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
    const tryAgain = () =>
      page.evaluate(() => {
        // No Try again on screen means the last one already loaded everything (changed with the controls above).
        const btn = [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLElement | undefined;
        btn?.click();
      });
    // The person opens the slider and sets Tax to 25% (through the range input, as a keyboard or a screen reader does).
    await page.click("#split-btn");
    await page.evaluate(() => {
      const el = document.querySelector("input.sl-tax") as HTMLInputElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(el, "25");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(200);
    const before = await read();
    // Try again, and the chain read fails this time.
    await page.evaluate(() => (window as unknown as { __chainFails: () => void }).__chainFails());
    await tryAgain();
    await page.waitForTimeout(800);
    const failed = await page.evaluate(() => ({ slider: document.getElementById("split") !== null, said: document.body.innerText }));
    // Try again once more: the chain answers.
    await page.evaluate(() => (window as unknown as { __chainBack: () => void }).__chainBack());
    await tryAgain();
    await page.waitForSelector("#tab-savings", { timeout: 20_000 });
    await page.waitForSelector("#split-btn", { timeout: 8_000 });
    await page.waitForTimeout(300);
    const recovered = await read();
    if (errors.length) throw new Error(errors.join("\n"));
    return { before, failed, recovered };
  } finally {
    await browser.close();
  }
}
