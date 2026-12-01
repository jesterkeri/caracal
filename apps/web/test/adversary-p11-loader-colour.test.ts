// Adversary p11 (the guided setup, 975dec1 against 651a990): the loading spinner on /setup is drawn white on the white page.
//
// 651a990 coloured the shared loader green (globals.css: .m3-loader { color: var(--c-green) }). The port's app.css is imported
// after globals.css (layout.tsx) and declares the same single-class selector with colour var(--color-on-green), which is
// white (tokens.css), meant for the loader inside Home's green hero. Same specificity, later source: it wins everywhere the
// design's own contextual overrides (.empty .m3-loader, .fbody .m3-loader) do not reach. /setup's "Checking what is set up"
// loader (app/setup/page.tsx) sits on the page wash, in none of those, so in light mode (the default, layout.tsx) the spinner
// is white on white, and so is Money's "Reading your pots and payments" one.
//
// Promise: docs/decisions.md 1 Dec ("every state that existed (checking ...) still shows what it showed", and the
// unrestyled-page rule "loses a style rule it relied on").
//
// Real: globals.css, tokens.css, app.css, bridge.css and money/money.css (the sheets /setup loads) read from disk, in the
// order layout.tsx and setup/page.tsx import them; the cascade for a bare .m3-loader worked out from them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const ORDER = ["src/app/globals.css", "src/styles/design/tokens.css", "src/styles/design/app.css", "src/styles/design/bridge.css", "src/app/money/money.css"];

type Rule = { selector: string; decls: Record<string, string> };

function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  let k = 0;
  while (k < text.length) {
    const open = text.indexOf("{", k);
    if (open === -1) break;
    const head = text.slice(k, open).trim();
    let depth = 0;
    let end = open;
    for (; end < text.length; end++) {
      if (text[end] === "{") depth++;
      else if (text[end] === "}" && --depth === 0) break;
    }
    const body = text.slice(open + 1, end);
    k = end + 1;
    // Conditional blocks (reduced motion, widths, dark scheme) never set the loader's colour; skip them.
    if (head.startsWith("@") || body.includes("{")) continue;
    const decls: Record<string, string> = {};
    for (const d of body.split(";")) {
      const c = d.indexOf(":");
      if (c > 0) decls[d.slice(0, c).trim()] = d.slice(c + 1).trim();
    }
    for (const selector of head.split(",")) out.push({ selector: selector.trim(), decls });
  }
  return out;
}

const all = ORDER.flatMap((p) => rulesOf(read(p)));

/** The value a custom property has on :root in light mode, following var() references. */
function rootVar(name: string, seen = 0): string | null {
  if (seen > 8) return null;
  let v: string | null = null;
  for (const r of all) if (r.selector === ":root" && r.decls[name] !== undefined) v = r.decls[name]!;
  if (v === null) return null;
  const m = /^var\((--[\w-]+)\)$/.exec(v);
  return m ? rootVar(m[1]!, seen + 1) : v.replace(/\s*\/\*.*$/, "");
}

/** The colour a bare <span class="m3-loader"> gets: the last declaration among rules whose whole selector is .m3-loader. */
function loaderColour(): string | null {
  let v: string | null = null;
  for (const r of all) if (r.selector === ".m3-loader" && r.decls["color"] !== undefined) v = r.decls["color"]!;
  if (v === null) return null;
  const m = /^var\((--[\w-]+)\)$/.exec(v);
  return m ? rootVar(m[1]!) : v;
}

describe("adversary p11: the loader on /setup is not drawn in the page's own colour", () => {
  it("control: the page behind it in light mode (the default) is white, and the green token is not", () => {
    expect(rootVar("--color-surface")?.toLowerCase()).toBe("#ffffff");
    expect(rootVar("--color-green")?.toLowerCase()).not.toBe("#ffffff");
  });

  it("control: 651a990 drew the bare loader green (the kit rule is still in globals.css)", () => {
    expect(read("src/app/globals.css")).toMatch(/\.m3-loader \{[^}]*color: var\(--c-green\)/);
  });

  it("a bare .m3-loader (outside .empty and .fbody) resolves to a colour that is not white", () => {
    const colour = loaderColour();
    expect(colour).not.toBeNull();
    expect(colour!.toLowerCase()).not.toBe("#ffffff");
  });
});
