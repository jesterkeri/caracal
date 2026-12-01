// Adversary p13 (pages the port did not restyle, b34466e against 651a990): the old kit's component rules left @layer components
// (decisions.md 1 Dec: "the old kit's component rules in globals.css are no longer inside @layer components"). Unlayered rules
// beat every Tailwind utility, which lives in @layer utilities. At 651a990 the utilities written on /split and /wallet won over
// the kit class on the same element; now the kit class wins and each utility is dead.
//
// Concretely on /split (two places): <p className="small muted leading-7"> holds <span className="addr addr-box box-decoration-clone
// px-1.5 py-0.5">. The page asked for a 28px line and a 6px by 2px padding on the boxed address so the box never crowds the lines
// above and below. .small (line-height 1.5, 19.5px) and .addr-box (padding 0.5rem 0.75rem; then the design's .addr, padding 4px 12px,
// which is later in the cascade) now win: the line is 19.5px and the box 8px (or 4px) tall each side of a 17px mono line.
// Also <a className="link self-start text-current"> in the result message: .link's green now beats text-current.
//
// Promise: docs/decisions.md 1 Dec (the brief's rule for unrestyled pages): a page "loses a style rule it relied on" through the
// stylesheet changes. The invariant checked is stylesheet-only: a utility a page puts on an element must still take effect, so no
// element may carry an unlayered kit class and a Tailwind utility for the same property.
//
// Real: src/app/globals.css and the page sources read from disk; nothing is mocked.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

/** Top-level single-class rules of a stylesheet that are NOT inside any @layer, @media or other at-rule, with the properties they set. */
function unlayeredClassRules(css: string): Map<string, Set<string>> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<string, Set<string>>();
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
    if (head.startsWith("@") || body.includes("{")) continue;
    const props = new Set(
      body
        .split(";")
        .map((d) => d.split(":")[0]!.trim())
        .filter(Boolean),
    );
    for (const s of head.split(",")) {
      const m = /^\.([A-Za-z0-9_-]+)$/.exec(s.trim());
      if (!m) continue;
      const cur = out.get(m[1]!) ?? new Set<string>();
      props.forEach((q) => cur.add(q));
      out.set(m[1]!, cur);
    }
  }
  return out;
}

/** The CSS property group a plain Tailwind utility sets (no variant prefix), or null. */
function utilityGroup(u: string): string | null {
  if (u.includes(":") && !/^text-\[color:/.test(u)) return null;
  if (/^-?p[xytblrse]?-/.test(u)) return "padding";
  if (/^leading-/.test(u)) return "line-height";
  if (/^text-(xs|sm|base|lg|xl|\dxl)$/.test(u)) return "font-size";
  if (/^gap(-[xy])?-/.test(u)) return "gap";
  if (/^min-h-/.test(u)) return "min-height";
  if (/^(text-current|text-\(color|text-\[color)/.test(u)) return "color";
  return null;
}
const sets = (props: Set<string>, group: string) => (group === "padding" ? [...props].some((p) => p.startsWith("padding")) : props.has(group));

const KIT = unlayeredClassRules(read("src/app/globals.css"));
const PAGES = ["src/app/split/page.tsx", "src/app/wallet/page.tsx", "src/app/signin/page.tsx", "src/app/privacy/page.tsx"];

function dead(): string[] {
  const out: string[] = [];
  for (const f of PAGES) {
    const t = read(f);
    for (const m of t.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const toks = (m[1] ?? m[2] ?? "").replace(/\$\{[^}]*\}/g, " ").split(/\s+/).filter(Boolean);
      const line = t.slice(0, m.index).split("\n").length;
      for (const k of toks) {
        const props = KIT.get(k);
        if (!props) continue;
        for (const u of toks) {
          const g = utilityGroup(u);
          if (g && sets(props, g)) out.push(`${f}:${line}  .${k} sets ${g}, so ${u} is dead`);
        }
      }
    }
  }
  return out;
}

describe("adversary p13: a utility on a page the port did not restyle still takes effect", () => {
  it("control: the kit rules are read as unlayered, and .small and .addr-box are among them", () => {
    expect(KIT.get("small")?.has("line-height")).toBe(true);
    expect([...(KIT.get("addr-box") ?? [])].some((p) => p.startsWith("padding"))).toBe(true);
  });

  // Changed by the caller after the fix (disclosed in docs/decisions.md, Adversary p13): this control pinned the dead utilities
  // themselves in /split's markup, which no fix can keep while the next assertion passes. It now checks that the scanner still
  // reads /split's boxed address sentences (the fix gives them classes whose rules sit outside @layer, in bridge.css).
  it("control: the scanner sees the markup it is about (/split's boxed address in its sentence)", () => {
    const t = read("src/app/split/page.tsx");
    expect(t).toMatch(/<p className="small muted [^"]*">\s*Your wallet deploys it at a fixed address, <span className="addr addr-box[^"]*">/);
  });

  it("no element on /split, /wallet, /signin or /privacy has a utility that an unlayered kit class on it overrides", () => {
    expect(dead()).toEqual([]);
  });
});
