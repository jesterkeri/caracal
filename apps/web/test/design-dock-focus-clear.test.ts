// Below 1024 px the tab bar and the + button float over the page's bottom edge (app.css .tabbar and .fab, position fixed).
// A control Tab scrolls into view must stop above them: measured in Chromium at 390 px before this rule, Sign out was 18%
// visible, See Safe to spend 9% and the last Money rows 0% (adversary p27's note); with it, every stop on Home, Money and
// Profile is in sight. This pins the rule that keeps the band clear, and that it covers the dock's height.
// Real: the stylesheets read from disk.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../src/styles/design/bridge.css"), "utf8");

describe("a focused control is never scrolled under the phone's floating dock", () => {
  it("below 1024 px the page keeps a bottom band clear when it scrolls to a focused control", () => {
    const m = /@media \(max-width: 1023px\) \{ html \{ scroll-padding-bottom: (\d+)px; \} \}/.exec(css);
    expect(m, "a scroll-padding-bottom rule for phone widths").not.toBeNull();
    // The + button is 62 px tall, 14 px (or the safe area) above the bottom edge, the tab bar about as tall; the band must cover them with room to spare.
    expect(Number(m![1])).toBeGreaterThanOrEqual(112);
  });
});
