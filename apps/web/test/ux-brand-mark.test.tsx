// The rail and Home's head drew the design mockup's placeholder cat (the sprite's #mark) instead of the approved
// Caracal mark (components/caracal-mark.tsx, approved 27 Nov; the app icon is the same mark). Joshua, 1 Dec: "fix the
// caracal logo within the app". Real: the Brand component and the source of every page; nothing faked.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Brand } from "../src/components/app-nav";

const APPROVED_VIEWBOX = 'viewBox="414.94 224.47 641.83 712.60"';
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith(".tsx") ? [join(d, f)] : []));

describe("the Caracal logo in the app is the approved mark", () => {
  it("the rail's brand draws the approved mark, coloured as the app icon", () => {
    const html = renderToStaticMarkup(<Brand />);
    expect(html).toContain(APPROVED_VIEWBOX);
    expect(html).toContain("brand-mark");
    expect(html).not.toContain("#mark");
  });
  it("no page or component draws the placeholder cat", () => {
    const src = new URL("../src", import.meta.url).pathname;
    const users = files(src).filter((f) => !f.endsWith("sprite.tsx") && readFileSync(f, "utf8").includes('href="#mark"'));
    expect(users).toEqual([]);
  });
});
