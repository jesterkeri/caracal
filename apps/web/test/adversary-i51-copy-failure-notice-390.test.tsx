// Adversary i51 (release/dec1 at caf1b11): the notice shown when the browser refuses to copy a pay link runs past its box and
// the screen at 390 px.
//
// Spec: "Display: readable and inside the screen at 390 px and 1280 px, light and dark; no text runs past its card."
// /invoices copy() (page.tsx) answers a refused clipboard write with the notice
//   `Caracal could not copy the link. Select and copy it yourself: ${link}`
// where link is https://<host>/pay/<56-character split contract id>/<32 hex ref>. That is one long word that wraps nowhere:
// the notice is a `.msg` paragraph (globals.css: padding and size only, no overflow-wrap), not the row's `.lk-url` (which has
// overflow-wrap: anywhere). The very text the person is told to select and copy is cut off by the box and the screen.
//
// Real: the real InvoicesPage (React state stubbed with recording setters, as test/adversary-i50-invoice-status-chip-nowrap-390.test.tsx
// does). Its real Copy pay link handler is called with a clipboard that rejects, and the notice it sets is the one drawn.
// Laid out in a local headless Chromium with the real stylesheets the app loads. Skipped (never passed) where that browser is not
// installed. Geometry only, no font assumed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { memoryStorage } from "./browser-storage";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";
const SPLIT = splitAddressFor(WALLET);
const REF = "0123456789abcdef0123456789abcdef";
const ORIGIN = "https://caracal.example";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const base = { invoice_ref: REF, split: SPLIT, client_name: "Ada Ltd", description: "", created_at: "2026-12-01T10:00:00Z", opens_by_ledger: 5000, txHash: null };
const open = { amount: BigInt(1_500_000_000), status: "open" as const };
const ready = { kind: "ready", account: "A", wallet: WALLET, split: SPLIT, rows: [{ ...base, chain: open }] };

type Node = { type?: unknown; props?: { children?: unknown; onClick?: () => unknown } };
function findCopyButton(n: unknown): Node | null {
  if (Array.isArray(n)) return n.map(findCopyButton).find(Boolean) ?? null;
  const el = n as Node;
  if (!el || typeof el !== "object" || !el.props) return null;
  if (el.type === "button" && JSON.stringify(el.props.children, (_k, v) => (typeof v === "function" ? undefined : v)).includes("Copy pay link")) return el;
  return findCopyButton(el.props.children);
}

/** Draws the page with React state stubbed (positions: load, amount, client, description, busy, notice, copied, tone). */
async function draw(states: unknown[], onSet?: (slot: number, v: unknown) => void): Promise<{ html: string; tree: unknown }> {
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    let i = 0;
    return {
      ...actual,
      default: actual,
      useState: (init: unknown) => {
        const slot = i++;
        return [slot < states.length ? states[slot] : init, (v: unknown) => onSet?.(slot, v)];
      },
      useEffect: () => {},
    };
  });
  vi.doMock("@/lib/stellar/kit", () => ({ getKit: async () => ({}), HTTPS_RPC_REQUIRED: "https" }));
  vi.stubGlobal("window", { localStorage: memoryStorage().localStorage, location: { origin: ORIGIN } });
  const mod = (await import("../src/app/invoices/page")) as { default: (p: never) => unknown };
  const tree = mod.default({} as never);
  return { html: renderToStaticMarkup(tree as never), tree };
}

const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS =
  ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/styles/design/profile.css", "../src/styles/design/invoices.css", "../src/styles/design/bridge-money.css", "../src/app/invoices/invoices.css"].map(css).join("\n") +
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

async function layout<T>(width: number, theme: string, body: string, read: () => T): Promise<T> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="${theme}" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell">${body}</div></body></html>`);
    return await page.evaluate(read);
  } finally {
    await browser.close();
  }
}

const noticeGeometry = () => {
  const msg = Array.from(document.querySelectorAll("p.msg")).find((p) => (p.textContent ?? "").includes("could not copy")) as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(msg);
  const text = range.getBoundingClientRect();
  return { textRight: Math.round(text.right), boxRight: Math.round(msg.getBoundingClientRect().right), screen: document.documentElement.clientWidth, pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth };
};

describe.skipIf(!HAS_BROWSER)("adversary i51: the refused-copy notice at 390 px", () => {
  it("the notice the real Copy pay link handler sets, with the link in it, stays inside its box and the screen", async () => {
    // 1. press the real Copy pay link button with a clipboard that refuses, and keep the notice it sets.
    const sets: Record<number, unknown> = {};
    const { tree } = await draw([ready], (slot, v) => (sets[slot] = v));
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    const button = findCopyButton(tree);
    expect(button, "the Copy pay link button").not.toBeNull();
    await button!.props!.onClick!();
    const said = sets[5] as string;
    expect(said).toContain("could not copy the link");
    expect(said).toContain(`${ORIGIN}/pay/${SPLIT}/${REF}`);
    // 2. draw that notice at 390 px.
    const { html } = await draw([ready, "", "", "", null, said, null, "bad"]);
    const g = await layout(390, "light", html, noticeGeometry);
    expect(g, JSON.stringify(g)).toMatchObject({ pageScrollsSideways: false });
    expect(g.textRight).toBeLessThanOrEqual(g.screen);
    expect(g.boxRight).toBeLessThanOrEqual(g.screen);
  }, 60_000);

  it("control: a notice without a link wraps inside the screen", async () => {
    const { html } = await draw([ready, "", "", "", null, "Caracal could not copy the link. Select and copy it yourself: please try again later from a browser that allows copying", null, "bad"]);
    const g = await layout(390, "light", html, noticeGeometry);
    expect(g.pageScrollsSideways).toBe(false);
    expect(g.boxRight).toBeLessThanOrEqual(g.screen);
  }, 60_000);
});
