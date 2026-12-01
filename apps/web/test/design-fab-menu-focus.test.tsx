// The phone's + button opens a menu of actions over a scrim. Its actions came before the button in the page, so Tab from the
// open + went to the page behind the scrim and the actions were reachable only by Shift+Tab (adversary p28's note, measured in
// Chromium at 390 px). Now the button comes first and the menu right after it, in one focus group: opening focuses the first
// action, focus leaving the group closes the menu, and Escape hands focus back to +. This pins the order and the wiring; the
// behaviour was walked in Chromium (Tab, Shift+Tab, Escape, a scrim click, an action click).
// Real: AppNav rendered to static markup and its source. Faked: the pathname.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));

import AppNav from "../src/components/app-nav";

const html = renderToStaticMarkup(<AppNav />);
const src = readFileSync(resolve(__dirname, "../src/components/app-nav.tsx"), "utf8");

describe("the + menu keeps keyboard focus with it", () => {
  it("the + button comes first and its menu right after it, inside one focus group", () => {
    const group = /<div class="fab-wrap">([\s\S]*?)<\/div><\/div>/.exec(html)?.[1] ?? "";
    expect(group.indexOf('class="fab sl"')).toBeGreaterThan(-1);
    expect(group.indexOf('id="fabmenu"')).toBeGreaterThan(group.indexOf('class="fab sl"'));
    expect(group).toContain("Edit split");
  });

  it("its actions are plain links in a labelled group, not an ARIA menu that promises arrow keys (Codex design R3)", () => {
    expect(html).not.toMatch(/role="menu(item)?"/);
    // Changed by the caller with the owner's UX decision of 1 Dec (every "Edit split" goes straight to Money's slider,
    // /money#split), disclosed: the menu's first item and its place are what this pins, as before.
    expect(html).toMatch(/<div class="fab-menu" id="fabmenu" role="group" aria-label="Quick actions"[^>]*><a class="fab-item fi-green sl" href="\/money#split"/);
  });

  it("closed, the menu is out of reach", () => {
    expect(html).toMatch(/id="fabmenu" role="group" aria-label="Quick actions" aria-hidden="true" inert=""/);
  });

  it("opening focuses the first action, leaving the group closes it, Escape returns focus to +", () => {
    expect(src).toMatch(/if \(open\) menu\.current\?\.querySelector<HTMLElement>\("\.fab-item"\)\?\.focus\(\)/);
    expect(src).toMatch(/onBlur=\{leave\}/);
    // Only focus moving elsewhere closes it; a blur to nothing (a tap on + in Safari, which does not focus buttons) does not
    expect(src).toMatch(/if \(to && !e\.currentTarget\.contains\(to\)\) setOpen\(false\)/);
    expect(src).toMatch(/setOpen\(false\);\s*plus\.current\?\.focus\(\);/);
  });
});
