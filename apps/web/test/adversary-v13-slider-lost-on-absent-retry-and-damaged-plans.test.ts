// Adversary v13 (fcea113): two ways Money drops the slider, and the numbers the person set on it, that v8 to v12 left open.
//
// 1. A Try again whose chain read answers "absent" (the RPC node is behind: the code itself calls this "a failed read",
//    money/page.tsx `failed`, "this browser's read of the network did not yet") after one that answered "present".
//    use-money.ts retry/setSplit keep the split already read only for an "error" answer (v12), so an "absent" answer replaces
//    it, `config` is null, no slider is drawn and what the person set is gone.
// 2. Plans that become unreadable while a touched Savings slider is on screen (another tab damages this browser's
//    plans record; Money hears it by the storage event). Money then draws the damaged-plans message with its own loader-style
//    slider (page.tsx `!plans.ok` branch, `whileLoading`); only that kind of slider hands its state over (savings-tab.tsx
//    `here`), so the Savings tab's slider that goes away leaves nothing behind and the new one starts shut at the saved split.
//
// Spec: "The slider never loses what the person set on it while Money moves between loading, failed, retried (Try again,
// including a retry whose reads fail) and loaded." and "whatever else on Money is loading, failed or damaged".
// Real: MoneyPage, SavingsTab, SplitEditor and the REAL useMoney hook, bundled with esbuild and run in Chromium, as in
// adversary-v12-chain-error-on-retry-drops-slider.test.ts. Faked: the wallet restore, the kit, the sign-in client, loadSplit.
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



type Seen = { slider: boolean; open: boolean | null; tax: string };
type Opts = { firstPaymentsFail: boolean; scenario: "retry-absent" | "retry-error" | "damaged-plans" };

describe.skipIf(!HAS_BROWSER)("adversary v13: the slider keeps what the person set", () => {
  it("control: a Try again whose chain read ERRORS keeps the slider and its numbers (v12)", async () => {
    const m = await run({ firstPaymentsFail: true, scenario: "retry-error" });
    expect(m.before, "the person opened the slider and set Tax to 25%").toEqual({ slider: true, open: true, tax: "25" });
    expect(m.after.slider).toBe(true);
    expect(m.after.tax).toBe("25");
  }, 120_000);

  it("a Try again whose chain read answers 'absent' (a node behind) keeps the slider and its numbers", async () => {
    const m = await run({ firstPaymentsFail: true, scenario: "retry-absent" });
    expect(m.before, "the person opened the slider and set Tax to 25%").toEqual({ slider: true, open: true, tax: "25" });
    expect(m.after.slider, `slider still on screen after the retry; page says: ${m.said.slice(0, 300)}`).toBe(true);
    expect(m.after.tax, "the person's 25% is theirs").toBe("25");
  }, 120_000);

  it("plans that become unreadable under a touched Savings slider leave the slider and its numbers", async () => {
    const m = await run({ firstPaymentsFail: false, scenario: "damaged-plans" });
    expect(m.before, "control: the Savings tab's slider is open at the person's 25%").toEqual({ slider: true, open: true, tax: "25" });
    expect(m.said, "control: Money now says the plans could not be read").toContain("Your plans could not be read");
    expect(m.after.slider, "the slider is still on screen").toBe(true);
    expect(m.after.open, "and still open").toBe(true);
    expect(m.after.tax, "and still at the person's 25%").toBe("25");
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
        const fail = o.firstPaymentsFail && payments === 1;
        const body = fail
          ? { status: 500, json: { error: "Your payments could not be read just now." } }
          : { status: 200, json: { status: "ok", splitContract: "CSPLITV13", payments: [], today: { rate: "1500.00", day: "2026-11-30" }, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
        return r.fulfill({ status: body.status, contentType: "application/json", body: JSON.stringify(body.json) });
      }
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        window.__wallet = "CWALLETV13SLIDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        window.__present = { kind: "present", split: "CSPLITV13", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: window.__wallet, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };
        window.__chain = window.__present;
        window.__chainDelay = 0;
        window.__chainError = () => { window.__chain = { kind: "error", split: "", message: "Caracal could not read the network: RPC down" }; };
        window.__chainAbsent = () => { window.__chain = { kind: "absent", split: "CSPLITV13", ledger: 100 }; };
        window.__damagePlans = () => {
          const key = "caracal-money-v1:" + window.__wallet;
          localStorage.setItem(key, "{not json");
          window.dispatchEvent(new StorageEvent("storage", { key }));
        };
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto("http://caracal.test/money#savings");
    await page.waitForSelector("#split-btn", { timeout: 15_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}\nbody: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    });
    const read = (): Promise<Seen> =>
      page.evaluate(() => ({
        slider: document.getElementById("split") !== null,
        open: document.getElementById("split")?.classList.contains("open") ?? null,
        tax: (document.querySelector("input.sl-tax") as HTMLInputElement | null)?.value ?? "none",
      }));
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
    if (o.scenario === "damaged-plans") {
      await page.evaluate(() => (window as unknown as { __damagePlans: () => void }).__damagePlans());
    } else {
      if (o.scenario === "retry-absent") await page.evaluate(() => (window as unknown as { __chainAbsent: () => void }).__chainAbsent());
      else await page.evaluate(() => (window as unknown as { __chainError: () => void }).__chainError());
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLElement | undefined;
        btn?.click();
      });
    }
    await page.waitForTimeout(900);
    const after = await read();
    const said = await page.evaluate(() => document.body.innerText);
    if (errors.length) throw new Error(errors.join("\n"));
    return { before, after, said };
  } finally {
    await browser.close();
  }
}
