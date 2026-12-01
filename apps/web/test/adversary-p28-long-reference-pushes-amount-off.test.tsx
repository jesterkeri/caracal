// Adversary p28 (c45a718): a payment whose invoice reference is one long word pushes its own amount off the screen, on Money's
// Earnings tab and in the payment sheet. The reference is the title of the row ("Latest payments") and of the sheet's head and
// facts. A reference is up to 64 bytes (contracts/split/src/lib.rs MAX_REF_LEN) and any printable ASCII, so a SHA-256 hex digest
// (64 characters, no space or hyphen to break at) is a valid one. Chromium at 320, 390 and 1280 px: the row is 894 px wide in a
// 288 to 512 px card, the amount ("+N375,000.00", "250.00 USDC") ends 570 px past the card and is not on screen at all; the
// reference itself is cut. In the sheet (phone), the sheet scrolls sideways and the "Invoice" and "From" values end 300 px past it.
//
// Promise: docs/decisions.md 2026-12-01 "Adversary p14" and "p25" (a fact is never cut; "nothing in the row is cut") and the
// port's rule: every figure or fact is readable at every width from 320 to 1440 px, never cut and never past the screen or its card.
// Home's Paid rows already wrap such a word (p25: overflow-wrap: anywhere on .pay-main); Money's rows and the sheet do not:
// bridge-money.css line 36 wraps ".mo-li .lt > span" and ".ms-body .lt b" but not ".mo-li .lt b", where the reference is.
//
// Real: MoneyPage and MoneySheets (the payment sheet) to static markup, laid out in a local headless Chromium with the real
// stylesheets the Money route loads (layout order, then page order). Faked: the useMoney hook (fixed state), today's date, the
// snackbar. Skipped (never passed) where that browser is not installed. The assertions use geometry only, not a font.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { MoneySheets } from "../src/app/money/sheets";
import { paysOf } from "../src/lib/money/derive";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP28REFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PAYER = "GPAYERP28REFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
// SHA-256 of "abc"-like digests are what people put in a reference field: 64 printable characters, one word.
const REF = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
const payments = [{ id: "0000000000000001-0000000001", txHash: "1".repeat(64), date: "2026-11-27", occurredAt: "2026-11-27T10:00:00Z", amount: "250.0000000", goal: "0.0000000", tax: "0.0000000", from: PAYER, invoiceRef: REF, rate }];
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "present", split: "CSPLITP28", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } } },
  earnings: { kind: "read", outcome: { status: "ok", splitContract: "CSPLITP28", payments, today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const money = renderToStaticMarkup(<MoneyPage />);
const sheet = renderToStaticMarkup(
  <MoneySheets open={{ kind: "pay", pay: paysOf(payments as never)[0]! }} onClose={() => {}} plans={EMPTY_PLANS} wallet={WALLET} today="2026-11-30" rate={rate} savePlans={() => true} toast={() => {}} goalPotUnits={BigInt(0)} goalThisMonthUnits={BigInt(0)} safeNow={null} safeAfterMove={() => null} />,
);
const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/styles/design/profile.css", "../src/styles/design/invoices.css", "../src/styles/design/money.css", "../src/styles/design/bridge-money.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
/** The few calls of playwright-core this test makes (the package is outside this repo, so its types are not installed here). */
type Playwright = {
  chromium: {
    launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{
      newPage(o: { viewport: { width: number; height: number } }): Promise<{ setContent(h: string): Promise<void>; evaluate<T>(f: () => T): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

async function layout<T>(width: number, body: string, read: () => T): Promise<T> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell">${body}</div></body></html>`);
    return await page.evaluate(read);
  } finally {
    await browser.close();
  }
}

/** How far past its list the amount of the Earnings tab's first payment row ends (px; 0 or less is inside). */
const rowOverrun = () => {
  const row = ([...document.querySelectorAll(".mo-li")] as HTMLElement[]).find((e) => e.textContent?.includes("9f86d081884c")) ?? null;
  const list = row?.closest(".list") as HTMLElement | null;
  const end = row?.querySelector(".mo-end") as HTMLElement | null;
  return { found: !!(row && list && end), amount: end?.textContent ?? "", pastList: end && list ? end.getBoundingClientRect().right - list.getBoundingClientRect().right : 0, listSW: list?.scrollWidth ?? 0, listCW: list?.clientWidth ?? 0 };
};

/** How far the sheet's content runs past the sheet (px). */
const sheetOverrun = () => {
  const d = document.querySelector("dialog") as HTMLDialogElement;
  d.showModal();
  return { facts: d.querySelectorAll(".dt-facts dd").length, scrollWidth: d.scrollWidth, clientWidth: d.clientWidth };
};

describe.skipIf(!HAS_BROWSER)("adversary p28: a long one-word invoice reference", () => {
  it("control: the row and the sheet are drawn and the row holds the amount", async () => {
    const r = await layout(1280, money, rowOverrun);
    expect(r.found).toBe(true);
    expect(r.amount).toContain("250.00");
    const s = await layout(1280, sheet, sheetOverrun);
    expect(s.facts).toBeGreaterThan(0);
  }, 60_000);

  for (const width of [320, 390, 1280])
    it(`Money's Latest payments row keeps its amount inside its card at ${width} px`, async () => {
      const r = await layout(width, money, rowOverrun);
      expect(r.pastList).toBeLessThanOrEqual(0);
      expect(r.listSW).toBeLessThanOrEqual(r.listCW);
    }, 60_000);

  for (const width of [320, 390])
    it(`the payment sheet does not scroll sideways at ${width} px`, async () => {
      const s = await layout(width, sheet, sheetOverrun);
      expect(s.scrollWidth).toBeLessThanOrEqual(s.clientWidth);
    }, 60_000);
});
