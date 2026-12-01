// Joshua, 1 Dec: "split should only have split". The split page shows one thing at a time, chosen by the link that
// opened it (lib/split/prefill.ts splitViewOf), and Money's slider hands it a split to confirm with the passkey.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MONEY_SPLIT_HREF, SPLIT_POTS_HREF, splitChangeHref, splitMoveHref, splitViewOf } from "../src/lib/split/prefill";

const search = (href: string) => new URL(href, "https://caracal.test").search;

describe("which part of the split page a link opens", () => {
  it("the page itself is the split alone", () => {
    expect(splitViewOf("")).toBe("split");
    expect(splitViewOf("?view=other")).toBe("split");
  });
  it("Money's slider opens the confirm step", () => {
    expect(splitViewOf(search(splitChangeHref("15", "40")))).toBe("confirm");
  });
  it("Money's Move to Spend opens the move", () => {
    expect(splitViewOf(search(splitMoveHref("5")))).toBe("move");
  });
  it("the split's own link opens the pots, withdraw and move", () => {
    expect(splitViewOf(search(SPLIT_POTS_HREF))).toBe("pots");
  });
  it("a malformed split in the link is not a confirm step", () => {
    expect(splitViewOf("?tax=abc&goal=40")).toBe("split");
  });
  it("Change your split goes to Money's slider", () => {
    expect(MONEY_SPLIT_HREF).toBe("/money#split");
  });
});

describe("each view hides everything else (globals.css)", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  it("the split view hides the pots, withdraw, move and confirm", () => {
    expect(css).toMatch(/\.split-v-split :is\(\.split-pots:not\(\.split-keep\), \.split-wd, \.split-mv, \.split-ch\)/);
  });
  it("the confirm view hides the summary, pots, withdraw and move", () => {
    expect(css).toMatch(/\.split-v-confirm :is\(\.split-summary, \.split-pots:not\(\.split-keep\), \.split-wd, \.split-mv\)/);
  });
});

describe("the split page's markup", () => {
  it("a hold, a stale read, a write elsewhere or an unconfirmed outcome keeps the pots on screen (adversary v1)", () => {
    expect(page).toContain('const keepPots = hold.held || stale || writingElsewhere || note.said?.tone === "unsure";');
    expect(page).toContain('className={`card split-pots${keepPots ? " split-keep" : ""}`}');
  });
  const page = readFileSync(new URL("../src/app/split/page.tsx", import.meta.url), "utf8");
  it("the confirm button is offered only for a split that can be saved", () => {
    expect(page).toContain('disabled={blocked || (pageView === "confirm" && !newOk)}');
  });
});
