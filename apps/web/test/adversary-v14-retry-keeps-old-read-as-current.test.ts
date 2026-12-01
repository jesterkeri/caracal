// Adversary v14 (9a0b7cc): a Try again whose chain read fails keeps the OLD read and presents it as the current pots.
//
// use-money.ts setSplit((now) => ((loaded.kind === "error" || loaded.kind === "absent") && now.kind === "read" && now.loaded.kind === "present" ? now : ...))
// keeps the split (and its pots) of an earlier read when a later read fails or answers "absent". Money (page.tsx) then reads the
// payments, which can succeed, and draws the full tabs from the old read with no word that this read failed. Nothing ties the
// kept read to the same wallet either, so a wallet that is now another one is shown with the previous wallet's pots.
//
// Spec: "Nothing is presented as the saved split, or as current pots, that is not." (brief, 1 Dec)
// Real: MoneyPage, SavingsTab, SplitEditor and the REAL useMoney hook, bundled with esbuild and run in Chromium, as in
// adversary-v13-slider-lost-on-absent-retry-and-damaged-plans.test.ts. Faked: the wallet restore, the kit, the sign-in client, loadSplit.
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

type Opts = { scenario: "control-retry-ok" | "retry-chain-error" | "retry-other-wallet" };

describe.skipIf(!HAS_BROWSER)("adversary v14: pots from an earlier read are not presented as current", () => {
  it("control: a retry whose reads both succeed shows the tabs with no failure", async () => {
    const m = await run({ scenario: "control-retry-ok" });
    expect(m.firstSaid, "control: the first load failed on the payments").toContain("This did not load");
    expect(m.tabs).toBe(true);
    expect(m.said).toContain("Savings goal");
  }, 120_000);

  it("a retry whose chain read ERRORS (payments fine) does not draw the tabs from the old pots without saying so", async () => {
    const m = await run({ scenario: "retry-chain-error" });
    expect(m.firstSaid, "control: the first load failed on the payments").toContain("This did not load");
    const says = /could not read the network|did not load/i.test(m.said);
    expect(m.tabs && !says, `tabs drawn from the old pots with no failure shown; page says: ${m.said.slice(0, 400)}`).toBe(false);
  }, 120_000);

  it("a retry after the wallet changed (chain read absent for the new one) never shows the old wallet's pots", async () => {
    const m = await run({ scenario: "retry-other-wallet" });
    expect(m.firstSaid, "control: the first load failed on the payments").toContain("This did not load");
    expect(m.said, `the old wallet's 10/20/70 pots must not be shown for the new wallet; page says: ${m.said.slice(0, 400)}`).not.toContain("Savings goal");
  }, 120_000);
});

async function run(o: Opts) {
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
        const fail = payments === 1;
        const body = fail
          ? { status: 500, json: { error: "Your payments could not be read just now." } }
          : { status: 200, json: { status: "ok", splitContract: "CSPLITV14", payments: [], today: { rate: "1500.00", day: "2026-11-30" }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        return r.fulfill({ status: body.status, contentType: "application/json", body: JSON.stringify(body.json) });
      }
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        window.__wallet = "CWALLETV14AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        window.__present = { kind: "present", split: "CSPLITV14", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: window.__wallet, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };
        window.__chain = window.__present;
        window.__chainDelay = 0;
        window.__chainError = () => { window.__chain = { kind: "error", split: "", message: "Caracal could not read the network: RPC down" }; };
        window.__chainAbsent = () => { window.__chain = { kind: "absent", split: "CSPLITV14", ledger: 100 }; };
        window.__otherWallet = () => { window.__wallet = "CWALLETV14BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"; };
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto("http://caracal.test/money#savings");
    await page.waitForSelector("button.btn-green", { timeout: 15_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}\nbody: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    });
    await page.waitForTimeout(300);
    const firstSaid = await page.evaluate(() => document.body.innerText);
    if (o.scenario === "retry-chain-error") await page.evaluate(() => (window as unknown as { __chainError: () => void }).__chainError());
    if (o.scenario === "retry-other-wallet") {
      await page.evaluate(() => (window as unknown as { __otherWallet: () => void }).__otherWallet());
      await page.evaluate(() => (window as unknown as { __chainAbsent: () => void }).__chainAbsent());
    }
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLElement | undefined;
      btn?.click();
    });
    await page.waitForTimeout(900);
    const said = await page.evaluate(() => document.body.innerText);
    const tabs = await page.evaluate(() => document.querySelector('[role="tablist"][aria-label="Money"]') !== null);
    if (errors.length) throw new Error(errors.join("\n"));
    return { firstSaid, said, tabs };
  } finally {
    await browser.close();
  }
}
