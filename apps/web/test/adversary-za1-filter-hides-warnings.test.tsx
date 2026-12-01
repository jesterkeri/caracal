// Adversary za1 (089ad3b): choosing a filter chip hides the invoices that need a look, and with them their warnings.
//
// Promise (brief spec 5): "warnings (uncertain opening, cancellation in flight, may still open) are always readable and never
// hidden by a filter or cut off."
// /invoices puts every invoice whose state is unsure (cancellation in flight, opening that may still land, status unknown)
// in the "Needs a look" group, whose row carries the warning sentence. invoices.css hides every group but the chosen one when
// a filter other than All is checked (`.iv-col:has(#ivf-sent:checked) .grp:not([data-g="sent"]) { display: none }`), so with
// "Sent" or "Paid" chosen the "Do not share its pay link meanwhile" warning is not on the page at all (the detail pane only
// shows through the #inv-<ref> address).
//
// Real: the real InvoicesPage (React state stubbed, as test/adversary-i50-invoice-status-chip-nowrap-390.test.tsx does) to
// static markup, laid out in a local headless Chromium with the real stylesheets the app loads, then the "Sent" chip is
// chosen. Skipped (never passed) where that browser is not installed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const REF2 = "fedcba9876543210fedcba9876543210";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

/** The component's own element tree with React's state stubbed to `states`, in order, as static markup. */
async function markup(load: () => Promise<{ default: (p: never) => unknown }>, states: unknown[], props: unknown): Promise<string> {
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return { ...actual, default: actual, useState: (init: unknown) => [i < states.length ? states[i++] : (i++, init), () => {}], useEffect: () => {} };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({}), HTTPS_RPC_REQUIRED: "https" }));
  vi.stubGlobal("window", { localStorage: memoryStorage().localStorage, location: { origin: "https://caracal.example" } });
  const mod = await load();
  return renderToStaticMarkup(mod.default(props as never) as never);
}

const base = { split: SPLIT, description: "", created_at: "2026-12-01T10:00:00Z", opens_by_ledger: 5000, txHash: null };
const open = { amount: BigInt(1_500_000_000), status: "open" as const };
const invoices = () =>
  markup(
    () => import("../src/app/invoices/page") as never,
    [
      {
        kind: "ready",
        account: "A",
        wallet: WALLET,
        split: SPLIT,
        rows: [
          { ...base, invoice_ref: REF, client_name: "Ada Ltd", chain: open },
          { ...base, invoice_ref: REF2, client_name: "Bola Ltd", chain: open, cancelling: 1234567 },
        ],
      },
      "",
      "",
      "",
      null,
      null,
      null,
      "bad",
    ],
    {},
  );

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS =
  ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/styles/design/invoices.css", "../src/app/invoices/invoices.css"].map(css).join("\n") +
  "\n.self-start{align-self:flex-start}\n";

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

/** Whether the cancelling invoice's row is laid out (not display: none) once a filter chip is chosen. */
// Each runs inside the page, so each is self-contained.
const afterAll = () => {
  (document.getElementById("ivf-all") as HTMLInputElement).click();
  const row = ([...document.querySelectorAll(".iv-list .iv-li")] as HTMLElement[]).find((r) => r.textContent?.includes("Bola Ltd"));
  const rect = row?.getBoundingClientRect();
  return { found: row !== undefined, shown: rect !== undefined && rect.width > 0 && rect.height > 0 };
};
const afterSent = () => {
  (document.getElementById("ivf-sent") as HTMLInputElement).click();
  const row = ([...document.querySelectorAll(".iv-list .iv-li")] as HTMLElement[]).find((r) => r.textContent?.includes("Bola Ltd"));
  const rect = row?.getBoundingClientRect();
  return { found: row !== undefined, shown: rect !== undefined && rect.width > 0 && rect.height > 0 };
};

describe.skipIf(!HAS_BROWSER)("adversary za1: a filter never hides an invoice that needs a look", () => {
  it("control: with All chosen the cancelling invoice is listed", async () => {
    const g = await layout(1280, await invoices(), afterAll);
    expect(g.shown).toBe(true);
  }, 60_000);

  it("with the Sent chip chosen, the invoice whose cancellation may still go through is still listed with its warning", async () => {
    const g = await layout(1280, await invoices(), afterSent);
    expect(g.found).toBe(true);
    expect(g.shown).toBe(true);
  }, 60_000);
});
