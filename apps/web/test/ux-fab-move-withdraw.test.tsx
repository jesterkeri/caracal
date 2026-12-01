// The + menu offers "Move or withdraw", which opens the pots view of the split page.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));

import AppNav from "../src/components/app-nav";

describe("the + menu", () => {
  it("has Move or withdraw, going to /split?view=pots", () => {
    const html = renderToStaticMarkup(<AppNav />);
    expect(html).toMatch(/<a class="fab-item [^"]*" href="\/split\?view=pots"[^>]*>Move or withdraw/);
  });
});
