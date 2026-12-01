// Adversary p6 (frame, 7f63bde against 651a990): on a phone no page of the app says it is Stellar testnet with test money.
//
// 651a990 drew a sticky phone top bar on every framed page with the "Stellar testnet" badge (globals.css: .topbar is shown
// below 1024px, .rail only above). The port draws the badge only inside the laptop rail, and app.css hides the whole
// .sidebar below 1024px (".sidebar { display: none; }"), while AppNav renders no .topbar. So on a phone Home, Money and Tax
// carry no testnet notice at all.
//
// Promise: docs/decisions.md 1 Dec ("Display only ... No word, number, link or condition changed"; "every state that existed
// ... still shows what it showed"). The testnet notice is the app's one statement that the money is not real.
//
// Real: AppNav rendered to markup, and src/styles/design/app.css read from disk. Faked: next/navigation's usePathname.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));

import AppNav from "../src/components/app-nav";

const css = readFileSync(resolve(__dirname, "../src/styles/design/app.css"), "utf8");

/** The markup with the laptop-only sidebar (and its contents) removed: what a phone can show. */
function outsideSidebar(html: string): string {
  const start = html.indexOf('<aside class="sidebar"');
  const end = html.indexOf("</aside>", start) + "</aside>".length;
  return start === -1 ? html : html.slice(0, start) + html.slice(end);
}

describe("adversary p6: the testnet notice on a phone", () => {
  const html = renderToStaticMarkup(<AppNav />);

  it("control: the laptop sidebar carries the testnet chip, and is hidden below 1024px", () => {
    expect(html).toMatch(/<aside class="sidebar"[\s\S]*Stellar testnet, test money[\s\S]*<\/aside>/);
    // The unconditional rule (outside any media query) hides it: a phone never sees it.
    expect(css).toMatch(/^\.sidebar \{ display: none; \}$/m);
  });

  it("something that is not the sidebar still says testnet, so a phone shows it", () => {
    expect(outsideSidebar(html)).toMatch(/testnet/i);
  });
});
