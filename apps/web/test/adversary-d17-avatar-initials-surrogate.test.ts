// Adversary d17 (2): the avatar's two letters are cut by UTF-16 code unit (app-nav.tsx `initials`: `words[0]![0]!`,
// `words[last]![0]!`, `slice(0, 2)`), so a Google display name whose first or last word starts with an emoji or another
// character outside the Basic Multilingual Plane ("Ada 🌸", "🦁 Bob") puts half of a surrogate pair on screen: the
// avatar chip shows a broken character (U+FFFD). The name comes from the person's own Google account
// (`user_metadata.full_name`), which is data the person or the network can produce.
//
// Promise: task spec goal 5 (a page states something false or shows something broken for data a person could produce)
// and the app frame's account chip (app-nav.tsx "Two letters for the avatar: from the name, else the email").
// A fix takes whole characters (Array.from / the first code point) and passes this test.
//
// Real: initials() from the app frame. Faked: nothing.
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));

import { initials } from "../src/components/app-nav";

/** A lone high or low surrogate: half of a character. */
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe("adversary d17: the avatar letters are whole characters", () => {
  it("control: two plain words give their first letters", () => {
    expect(initials({ name: "Ada Obi", email: "ada@example.com" })).toBe("AO");
    expect(LONE.test(initials({ name: "Ada Obi", email: null }))).toBe(false);
  });

  it("a name that ends in an emoji does not leave half of it in the avatar", () => {
    const got = initials({ name: "Ada 🌸", email: "ada@example.com" });
    expect(LONE.test(got), JSON.stringify(got)).toBe(false);
  });

  it("a name that starts with an emoji does not leave half of it in the avatar", () => {
    const got = initials({ name: "🦁 Bob", email: "bob@example.com" });
    expect(LONE.test(got), JSON.stringify(got)).toBe(false);
  });
});
