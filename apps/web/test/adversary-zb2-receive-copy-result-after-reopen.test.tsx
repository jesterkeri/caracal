// Adversary zb2 (089ad3b): a copy answered after the sheet was closed and opened again is reported as this opening's.
//
// Promise (brief spec A): "Copy success and failure are reported truthfully and only for the current opening."
// receive.tsx clears `said` when an opening starts (the y1 fix), but a clipboard write that is still pending is not tied
// to the opening that started it: its `.then` calls setSaid("Address copied.") whenever it settles. Sequence: open, press
// Copy address (the write is pending, as when the browser is waiting on a clipboard permission), close, open again (said is
// cleared), then the first write settles. The second opening now shows "Copied" and says "Address copied." though nothing
// was copied in it. The same hole shows a stale failure.
//
// Real: the real ReceiveMoney, driven through its own handlers. Faked: React's useState/useEffect (a small slot store so
// the component can be re-rendered by call position, as the page tests do), createPortal (the node itself), window,
// document, history and navigator.clipboard (a write the test settles by hand).
import { afterEach, describe, expect, it, vi } from "vitest";

const WALLET = "CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.doUnmock("react-dom");
  vi.resetModules();
});

type El = { type: unknown; props: { children?: unknown; onClick?: () => void; className?: string; "aria-label"?: string } };
const isEl = (n: unknown): n is El => typeof n === "object" && n !== null && "props" in n;
function walk(n: unknown, visit: (e: El) => void): void {
  if (Array.isArray(n)) return n.forEach((c) => walk(c, visit));
  if (!isEl(n)) return;
  visit(n);
  walk(n.props.children, visit);
}
function text(n: unknown): string {
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(text).join("");
  return isEl(n) ? text(n.props.children) : "";
}

async function mount() {
  const slots: unknown[] = [];
  let i = 0;
  vi.resetModules();
  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    const useState = (init: unknown) => {
      const k = i++;
      if (!(k in slots)) slots[k] = init;
      return [slots[k], (v: unknown) => void (slots[k] = typeof v === "function" ? (v as (x: unknown) => unknown)(slots[k]) : v)];
    };
    return { ...actual, default: actual, useState, useEffect: () => {} };
  });
  vi.doMock("react-dom", async () => {
    const actual = await vi.importActual<typeof import("react-dom")>("react-dom");
    return { ...actual, default: actual, createPortal: (node: unknown) => node };
  });
  const writes: { resolve: () => void; reject: () => void }[] = [];
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal("window", { location: { hash: "", pathname: "/home", search: "" }, addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: () => new Promise<void>((resolve, reject) => writes.push({ resolve, reject: () => reject(new Error("denied")) })) },
  });
  const { ReceiveMoney } = await import("../src/app/home/receive");
  const render = () => {
    i = 0;
    return ReceiveMoney({ wallet: WALLET });
  };
  const press = (label: (e: El) => boolean) => {
    let hit: El | null = null;
    walk(render(), (e) => {
      if (!hit && e.type === "button" && label(e)) hit = e;
    });
    if (!hit) throw new Error("button not found");
    (hit as El).props.onClick?.();
  };
  return {
    writes,
    /** What the person reads in the open sheet. */
    read: () => text(render()),
    openIt: () => press((e) => text(e.props.children).includes("Receive money")),
    copy: () => press((e) => String(e.props.className).includes("rcv-copy")),
    close: () => press((e) => e.props["aria-label"] === "Close"),
  };
}

describe("adversary zb2: Receive reports a copy only for the opening it was made in", () => {
  it("control: in one opening, a copy that succeeds is reported", async () => {
    const m = await mount();
    m.openIt();
    m.copy();
    m.writes[0]!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(m.read()).toContain("Copied");
  });

  it("a write still pending from a closed opening does not report success in the next opening", async () => {
    const m = await mount();
    m.openIt();
    m.copy();
    m.close();
    m.openIt();
    expect(m.read()).not.toContain("Copied");
    m.writes[0]!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(m.read()).not.toContain("Copied");
  });

  it("a write that fails after a closed opening does not report a failure in the next opening", async () => {
    const m = await mount();
    m.openIt();
    m.copy();
    m.close();
    m.openIt();
    m.writes[0]!.reject();
    await Promise.resolve();
    await Promise.resolve();
    expect(m.read()).not.toContain("Could not copy");
  });
});
