// Adversary p29 (8e73aa2): the p28 fix added `.li .lt b, .mo-li .lt b { white-space: normal; overflow-wrap: anywhere }` to
// bridge.css so a 64-character one-word invoice reference breaks inside the word. The rule is global, so it also reaches every
// list row's fixed title. On Profile, the "Appearance" row (title, then the Light, Dark and Auto toggle in the same row) leaves
// its title 94 px at 360 px wide, and "Appearance" is 101 px in Poppins: it now breaks inside the word ("Appearanc" / "e"),
// where c45a718 drew it whole on one line (measured in Chromium on the preview server at 360 px: with the rule's wrapping taken
// away the word ended at x=189, 5 px short of the toggle at x=194). The same rule breaks "Appearance" at 320 and 340 px.
// Money's Savings tab breaks a shortened source address ("GDN4...AL2M", 98 px) in a 74 to 99 px title at 320 and 340 px.
//
// Promise: the task's rule that a list row elsewhere (Profile, Cash out, Money sources, bills or subscriptions) must not break
// a short word or a number mid-way, and docs/decisions.md 2026-12-01 "Adversary p28" ("a list row's name ... now break[s]
// inside such a word", meant for the long reference, not for short fixed titles).
// The test asserts two things for every title in Profile's rows at 350 to 400 px (where c45a718 passed both): no short word (20 characters or fewer) is
// wider than the box it is drawn in (that is, none is split), and the title's text does not overlap another part of its row.
// Either fix (keep the word whole and give the title room, or stack the toggle) passes; so does the c45a718 layout (it fails the
// second only below about 350 px, outside this sweep); the current one fails the first.
//
// Real: ProfilePage to static markup, laid out in a local headless Chromium with the real stylesheets the Profile route loads
// (layout order, then the page's own). Faked: the useMoney hook (fixed state) and the snackbar. Fonts: this machine has no
// Poppins, so the page falls back to the system sans, narrower than Poppins; the sweep covers 350 to 400 px so some width in it
// is tight enough in either face. Skipped (never passed) where that browser is not installed.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ProfilePage from "../src/app/profile/page";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP29PROFILEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "absent" } },
  earnings: { kind: "idle" },
  plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const profile = renderToStaticMarkup(<ProfilePage />);
const css = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const SHEETS = ["../src/app/globals.css", "../src/styles/design/tokens.css", "../src/styles/design/app.css", "../src/styles/design/bridge.css", "../src/styles/design/profile.css", "../src/styles/design/bridge-profile.css"].map(css).join("\n");

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const HAS_BROWSER = existsSync(CHROME) && existsSync(PLAYWRIGHT);
/** The few calls of playwright-core this test makes (the package is outside this repo, so its types are not installed here). */
type Playwright = {
  chromium: {
    launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<{
      newPage(o: { viewport: { width: number; height: number } }): Promise<{ setContent(h: string): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>; evaluate<T, A>(f: (a: A) => T, a: A): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

type Row = { title: string; split: string[]; overlaps: string[] };

/** For each width, every row title on the page: the short words split inside, and the parts of its row its text overlaps. */
async function sweep(widths: number[]): Promise<Record<number, Row[]>> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  const browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  try {
    const page = await browser.newPage({ viewport: { width: widths[0]!, height: 900 } });
    await page.setContent(`<!doctype html><html lang="en" data-theme="light" data-cur="ngn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHEETS}</style></head><body><div class="shell">${profile}</div></body></html>`);
    const out: Record<number, Row[]> = {};
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      out[w] = await page.evaluate((): Row[] => {
        const rows: Row[] = [];
        for (const b of Array.from(document.querySelectorAll<HTMLElement>(".li .lt b"))) {
          const cs = getComputedStyle(b);
          const box = b.getBoundingClientRect().width;
          const probe = document.createElement("span");
          probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing}`;
          document.body.appendChild(probe);
          const split: string[] = [];
          for (const word of (b.textContent ?? "").trim().split(/[\s-]+/).filter(Boolean)) {
            probe.textContent = word;
            if (word.length <= 20 && probe.getBoundingClientRect().width > box + 0.5) split.push(word);
          }
          probe.remove();
          const range = document.createRange();
          range.selectNodeContents(b);
          const texts = Array.from(range.getClientRects());
          const li = b.closest(".li") as HTMLElement;
          const overlaps: string[] = [];
          for (const other of Array.from(li.querySelectorAll<HTMLElement>("*"))) {
            if (other.contains(b) || b.contains(other) || other.contains(li) || !other.offsetParent) continue;
            if (other.closest(".lt")) continue;
            const r = other.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            if (texts.some((t) => t.left < r.right - 1 && t.right > r.left + 1 && t.top < r.bottom - 1 && t.bottom > r.top + 1)) overlaps.push(other.className || other.tagName);
          }
          rows.push({ title: (b.textContent ?? "").trim(), split, overlaps });
        }
        return rows;
      }, undefined);
    }
    return out;
  } finally {
    await browser.close();
  }
}

const WIDTHS = [350, 354, 358, 362, 366, 370, 380, 390, 400];

describe.skipIf(!HAS_BROWSER)("adversary p29: Profile's short row titles", () => {
  it("control: the Appearance row is drawn", async () => {
    const r = await sweep([390]);
    expect(r[390]!.some((x) => x.title === "Appearance")).toBe(true);
  }, 60_000);

  it("no short word in a Profile row title is split inside, and no title text overlaps its row, at 350 to 400 px", async () => {
    const r = await sweep(WIDTHS);
    const bad = WIDTHS.flatMap((w) => r[w]!.filter((x) => x.split.length > 0 || x.overlaps.length > 0).map((x) => `${w}px ${x.title}: split [${x.split.join(", ")}], overlaps [${x.overlaps.join(", ")}]`));
    expect(bad).toEqual([]);
  }, 60_000);
});
