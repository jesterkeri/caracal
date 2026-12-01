// Adversary u1 (bc3fdaf): the + menu's "Edit split" (and Home's) now go to /money#split. On any page but Money that is a
// page load, and Money reads the hash when it mounts. But the + menu is on Money too: there the link is a same-document hash
// change, no page load happens, and Money has no hashchange listener (money/page.tsx reads window.location.hash only in the
// useState initialiser; savings-tab.tsx SplitEditor reads it only in its initialiser). So on Money's Earnings or Spending tab
// "Edit split" changes the address bar and nothing else: no Savings tab, no slider. Before this change the menu went to /split.
//
// Spec: "2. Every 'Edit split' (Home's pots header, the phone + menu) goes to /money#split (the slider)."
// Real: AppNav's own + menu link (its href is read from the rendered markup), the real MoneyPage and SplitEditor bundled with
// esbuild and run in Chromium at http://caracal.test/money, the link clicked as a person would. Faked: the useMoney hook.
// Needs the Chromium of the brief (read only); without it the suite is skipped, never passed.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/money" }));
import AppNav from "../src/components/app-nav";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);

type Page = {
  route(url: string, h: (r: { fulfill(o: { status: number; contentType: string; body: string }): Promise<void> }) => Promise<void>): Promise<void>;
  goto(url: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  waitForLoadState(s: "load"): Promise<void>;
  waitForSelector(s: string, o?: { timeout: number }): Promise<unknown>;
  evaluate<T, A = undefined>(f: (a: A) => T, a?: A): Promise<T>;
  on(ev: string, f: (e: unknown) => void): void;
};
type Playwright = {
  chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> };
};
const WEB = fileURLToPath(new URL("..", import.meta.url));

/** The + menu's "Edit split" link, as AppNav writes it. */
const EDIT_SPLIT = /<a class="fab-item[^"]*" href="([^"]*)"[^>]*>Edit split/.exec(renderToStaticMarkup(<AppNav />))?.[1] ?? "";

const ENTRY = `
import { createRoot } from "react-dom/client";
import MoneyPage from "@/app/money/page";
createRoot(document.getElementById("root")).render(<MoneyPage />);
`;
const USE_MONEY = `
export const useMoney = () => window.__money;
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

/** Opens Money at `start`; if `click`, follows the + menu's Edit split link from there. Returns what the person then sees. */
async function run(start: string, click: boolean) {
  const js = await bundle();
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("http://caracal.test/**", async (r) => {
      const html = `<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div class="shell"><div id="root"></div></div><script>
        const W = "CWALLETU1EDITSPLITAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        const U = (n) => BigInt(n) * 10000000n;
        const rate = { rate: "1500.00", day: "2026-11-30" };
        window.__money = { who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: W },
          split: { kind: "read", loaded: { kind: "present", split: "CSPLITU1", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: W, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
          earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITU1", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
          plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } }, taxSeen: null, savePlans: () => true, retry: () => {} };
      </script><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
      await r.fulfill({ status: 200, contentType: "text/html", body: html });
    });
    await page.goto(`http://caracal.test/money${start}`);
    await page.waitForSelector("#tab-savings", { timeout: 20_000 }).catch(async (e) => {
      throw new Error(`${e}\nerrors: ${errors.join(" | ")}`);
    });
    if (click) {
      await page.evaluate((href) => {
        const a = document.createElement("a");
        a.href = href;
        a.id = "edit-split-link";
        a.textContent = "Edit split";
        document.body.appendChild(a);
        a.click();
      }, EDIT_SPLIT);
      // Changed wait (disclosed, fix 1 Dec): 300 ms assumed Money would react in the same document. The fix loads Money again
      // at /money#split, and the old document stays on screen until the new one is ready, so the read waits for that load.
      // What is read and asserted is unchanged.
      await page.waitForTimeout(300);
      await page.waitForLoadState("load");
      await page.waitForSelector("#tab-savings", { timeout: 20_000 });
      await page.waitForTimeout(300);
    }
    const seen = await page.evaluate(() => ({
      hash: location.hash,
      tab: document.getElementById("tab-savings")?.getAttribute("aria-selected") ?? "none",
      open: document.getElementById("split-btn")?.getAttribute("aria-expanded") ?? "none",
    }));
    if (errors.length) throw new Error(errors.join("\n"));
    return seen;
  } finally {
    await browser.close();
  }
}

describe("the + menu's Edit split", () => {
  it("points at the slider", () => {
    expect(EDIT_SPLIT).toBe("/money#split");
  });
  describe.skipIf(!HAS_BROWSER)("in Chromium", () => {
    it("control: Money opened at /money#split shows the Savings tab with the slider open", async () => {
      const m = await run("#split", false);
      expect(m.tab).toBe("true");
      expect(m.open).toBe("true");
    }, 120_000);
    it("followed while already on Money's Earnings tab, shows the Savings tab with the slider open", async () => {
      const m = await run("", true);
      expect(m.hash, "the address bar did change").toMatch(/^#(split|savings)$/);
      expect(m.tab, "Savings tab selected").toBe("true");
      expect(m.open, "slider open").toBe("true");
    }, 120_000);
  });
});
