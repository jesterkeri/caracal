// Home on a 390 x 844 phone: the Spend card's "See Safe to spend" and the Tax card's "See tax estimate" are visible and
// nothing (the tab bar, the + button, the next card) sits over their centre when a person scrolls to them.
//
// Real: HomePage and AppNav to static markup, laid out in Chromium with the stylesheets Home loads. Faked: the useMoney hook,
// today's date, the snackbar, the router path. Skipped where that Chromium is not installed (as the p26 test).
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AppNav from "../src/components/app-nav";
import HomePage from "../src/app/home/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETUXHOMEPOTSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITUX", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: {
    kind: "read",
    outcome: { status: "ok", splitContract: "CSPLITUX", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true },
  },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const html = renderToStaticMarkup(
  <div className="shell">
    <AppNav />
    <HomePage />
  </div>,
);
const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/app/money/money.css"].filter((f) => existsSync(new URL(f, import.meta.url))).map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
type Playwright = {
  chromium: {
    launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{
      newPage(o: { viewport: { width: number; height: number } }): Promise<{ setContent(h: string): Promise<void>; evaluate<T>(f: () => T): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

/** What is on top at the centre of each action, once it is scrolled into view the way a person would (to the screen's middle, then to its end). */
async function measure() {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}\n*, *::before, *::after { transition: none !important; animation: none !important; }</style></head><body>${html}</body></html>`);
    return await page.evaluate(() => {
      const hit = (a: Element) => {
        const r = a.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { inCard: !!a.closest(".pcard"), visible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight, ok: !!top && a.contains(top), over: top ? `${top.tagName}.${top.className}<${top.closest(".pcard")?.getAttribute("data-pot")}` : "none", rect: [r.top, r.bottom, document.querySelector('[data-pot="tax"]')!.getBoundingClientRect().bottom, document.querySelector('[data-pot="goal"]')!.getBoundingClientRect().top] };
      };
      const find = (t: string) => [...document.querySelectorAll("a")].find((a) => a.textContent?.includes(t));
      const out: Record<string, { ends: ReturnType<typeof hit>[]; found: boolean }> = {};
      for (const [name, text, open] of [["tax", "See tax estimate", "tax"], ["spend", "See Safe to spend", ""]] as const) {
        // The markup is static, so opening a card is done as the page does: data-open on the card, inert off its body.
        if (open) {
          document.querySelector(`[data-pot="${open}"]`)!.setAttribute("data-open", "true");
          document.getElementById(`pot-${open}`)!.removeAttribute("inert");
        }
        const a = find(text);
        const ends: ReturnType<typeof hit>[] = [];
        if (a) {
          // The scroll rest points a person reaches: the link centred, and the page's very end.
          a.scrollIntoView({ block: "center" });
          ends.push(hit(a));
          window.scrollTo(0, document.documentElement.scrollHeight);
          ends.push(hit(a));
        }
        out[name] = { ends, found: !!a };
      }
      return out;
    });
  } finally {
    await browser.close();
  }
}

describe.skipIf(!HAS_BROWSER)("Home pot actions on a 390 px phone", () => {
  it("both actions are drawn, and nothing covers their centre", async () => {
    const m = await measure();
    expect(m.tax!.found).toBe(true);
    expect(m.spend!.found).toBe(true);
    for (const k of ["tax", "spend"]) for (const e of m[k]!.ends) expect(e, k).toMatchObject({ ok: true, visible: true, inCard: false });
  }, 60_000);
});
