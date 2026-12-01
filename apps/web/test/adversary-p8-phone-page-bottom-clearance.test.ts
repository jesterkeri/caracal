// Adversary p8 (frame and pages the port did not restyle, e854df3 against 651a990): on a phone the floating tab bar and the +
// button cover the last lines of /wallet and /split.
//
// 651a990 reserved room for the fixed tab bar on every framed page: globals.css had
//   html:has(.tabbar) body { padding-bottom: 96px; }
// The port deleted that "App frame" block. The design's .main carries its own bottom room (app.css: padding 0 var(--gutter) 124px),
// but /wallet and /split keep their <main className="page"> (globals.css: .page { padding: 1.5rem 1rem 3rem }), so below 1024px
// they end 48px above the bottom of the document while app.css draws the tab bar (bottom 14px, 60px high) and the + button
// (bottom 14px, 62px high) up to 76px above it. At the end of the page the last control (Wallet's Disconnect) and the last line
// of Split sit under them, and there is nothing left to scroll.
//
// Promise: docs/decisions.md 1 Dec ("every control stays reachable ... on every page the frame wraps, including pages the port
// did not restyle (/wallet, /split ...)", no text overlapping).
//
// Real: globals.css, tokens.css, app.css and bridge.css read from disk, in the order layout.tsx imports them, and the cascade for
// main.page, body and .shell on a 390px-wide screen worked out from them. A browser is not available here (its shared libraries
// are missing), so the layout is computed from the declared lengths, not measured.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
// The order layout.tsx imports them in: the kit first, then the design's files, which win where they meet.
const SHEETS = ["src/app/globals.css", "src/styles/design/tokens.css", "src/styles/design/app.css", "src/styles/design/bridge.css"].map(read);
const PHONE = 390;

type Decl = { prop: string; value: string };
type Rule = { selector: string; decls: Decl[] };

function noComments(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** The style rules that apply at `width`, in source order. Media blocks are kept only when their width conditions hold. */
function rulesAt(css: string, width: number): Rule[] {
  const out: Rule[] = [];
  const text = noComments(css);
  const walk = (src: string) => {
    let k = 0;
    while (k < src.length) {
      const open = src.indexOf("{", k);
      if (open === -1) break;
      const head = src.slice(k, open).trim();
      let depth = 0;
      let end = open;
      for (; end < src.length; end++) {
        if (src[end] === "{") depth++;
        else if (src[end] === "}" && --depth === 0) break;
      }
      const body = src.slice(open + 1, end);
      k = end + 1;
      if (head.startsWith("@media")) {
        const q = head.slice(6);
        const min = /\(min-width:\s*([\d.]+)px\)/.exec(q);
        const max = /\(max-width:\s*([\d.]+)px\)/.exec(q);
        const other = /prefers-|hover|pointer|orientation|print|height/.test(q);
        if (!other && (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]))) walk(body);
      } else if (head.startsWith("@")) {
        continue;
      } else if (!body.includes("{")) {
        const decls = body
          .split(";")
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => {
            const c = d.indexOf(":");
            return { prop: d.slice(0, c).trim(), value: d.slice(c + 1).trim() };
          });
        for (const selector of head.split(",")) out.push({ selector: selector.trim(), decls });
      }
    }
  };
  walk(text);
  return out;
}

const px = (v: string): number | null => {
  const m = /^(-?[\d.]+)(px|rem)$/.exec(v.trim());
  return m ? Number(m[1]) * (m[2] === "rem" ? 16 : 1) : null;
};

/** The bottom padding a rule declares, from padding-bottom or the padding shorthand. */
function bottomPadding(d: Decl): number | null {
  if (d.prop === "padding-bottom") return px(d.value);
  if (d.prop !== "padding") return null;
  const v = d.value.split(/\s+/);
  return px(v.length === 1 ? v[0]! : v.length === 2 ? v[0]! : v[2]!);
}

/** The bottom padding that wins for an element, given the selectors that target it (the last one declared wins; a :has() one beats a bare one). */
function bottomRoom(matches: (selector: string) => number): number {
  let best: { tier: number; at: number; px: number } | null = null;
  let at = 0;
  for (const css of SHEETS)
    for (const r of rulesAt(css, PHONE)) {
      at++;
      const tier = matches(r.selector);
      if (tier === 0) continue;
      for (const d of r.decls) {
        const v = bottomPadding(d);
        if (v !== null && (!best || tier > best.tier || (tier === best.tier && at > best.at))) best = { tier, at, px: v };
      }
    }
  return best?.px ?? 0;
}

// What /wallet and /split are: <main className="page" id="main"> inside <div class="shell">, under <body>.
const forMain = (s: string) => (/^(main)?\.page$/.test(s) ? 1 : 0);
const forBody = (s: string) => (s === "body" ? 1 : /^html:has\(\.tabbar\) body$/.test(s) ? 2 : 0);
const forShell = (s: string) => (s === ".shell" ? 1 : 0);

describe("adversary p8: the phone tab bar and + button do not sit on the end of /wallet and /split", () => {
  const app = noComments(read("src/styles/design/app.css"));

  it("control: app.css draws the tab bar at 14px with 50px tabs and 5px padding, and the + button at 14px, 62px high, below 1024px", () => {
    expect(app).toMatch(/\.tabbar \{[^}]*bottom: max\(14px, env\(safe-area-inset-bottom\)\)/);
    expect(app).toMatch(/@media \(max-width: 1023px\) \{\s*\.tabbar \{[^}]*padding: 5px;[^}]*\}\s*\.tab \{ width: 50px; height: 50px; \}/);
    expect(app).toMatch(/\.fab \{[^}]*bottom: max\(14px, env\(safe-area-inset-bottom\)\)[^}]*width: 62px; height: 62px/);
  });

  it("control: the design's own .main reserves more than the + button's top edge", () => {
    expect(rulesAt(app, PHONE).some((r) => r.selector === ".main" && r.decls.some((d) => (bottomPadding(d) ?? 0) >= 76))).toBe(true);
  });

  it("the room under /wallet's and /split's last line is at least the + button's top edge (14px + 62px)", () => {
    const room = bottomRoom(forMain) + bottomRoom(forBody) + bottomRoom(forShell);
    expect(room).toBeGreaterThanOrEqual(76);
  });
});
