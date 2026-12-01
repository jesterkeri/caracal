// Adversary zc2 (d2e27ec): the Due date shown beside the 7, 14 and 30 day chips is not the one saved when Create is pressed
// just after the Lagos day turns over.
//
// Promise (brief spec 1): "the due date saved with its details is exactly the one shown when Create was pressed".
// DueRow (src/app/invoices/new-invoice.tsx) draws dayAfter(days) once and again only from a 60 s setInterval, while
// chosenDueOn() (read at the press) computes dayAfter(days) afresh. For up to 60 s after Lagos midnight the row still shows the
// old day, so a person who sees "Due 15 Dec" and presses Create saves 16 Dec, which "Pay link ready" then also shows.
// Real: the real DueRow and chosenDueOn; React's state and effects are a small per-position store (the repo's page tests fake
// hooks by call position), only the clock is faked.
import { afterEach, describe, expect, it, vi } from "vitest";

type El = { type?: unknown; props?: Record<string, unknown> };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join("") : typeof n === "string" || typeof n === "number" ? String(n) : typeof n === "object" && n !== null ? text((n as El).props?.children) : "");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock("react");
  vi.resetModules();
});

describe("adversary zc2: the Due date shown is the one saved", () => {
  it("shortly after Lagos midnight the date drawn beside a day chip is still the date chosenDueOn() returns", async () => {
    vi.useFakeTimers();
    // 22:59:30 UTC on 1 Dec is 23:59:30 in Lagos (UTC+1).
    vi.setSystemTime(new Date("2026-12-01T22:59:30Z"));
    const store: unknown[] = [];
    let at = 0;
    const effects: (() => unknown)[] = [];
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      const useState = (init: unknown) => {
        const i = at++;
        if (!(i in store)) store[i] = init;
        // A state change draws again, as React does; nothing else does.
        return [store[i], (v: unknown) => void ((store[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(store[i]) : v), (tree = render()))];
      };
      return { ...actual, default: actual, useState, useEffect: (fn: () => unknown) => void effects.push(fn) };
    });
    const nv = await import("../src/app/invoices/new-invoice");
    let tree: unknown = null;
    const render = () => {
      at = 0;
      return (nv.DueRow as unknown as (p: object) => unknown)({});
    };
    // The default choice, drawn: 14 days.
    tree = render();
    effects.splice(0).forEach((fn) => fn());
    const shownDay = (t: unknown) => {
      let v = "";
      walk(t, (el) => {
        if (el.type === "span" && String(el.props?.className) === "tf-v num") v = text(el);
      });
      return v;
    };
    expect(shownDay(tree)).toBe("15 Dec");
    expect(nv.chosenDueOn()).toBe("2026-12-15");

    // 40 s later it is 00:00:10 on 2 Dec in Lagos; the row's own redraw is 20 s away. The person presses Create now.
    await vi.advanceTimersByTimeAsync(40_000);
    // The screen is the last draw: nothing has changed state since, so nothing has been drawn again.
    const saved = nv.chosenDueOn();
    expect(saved).toBe("2026-12-16");
    expect(shownDay(tree), `Due drawn at the press was ${shownDay(tree)} but ${saved} would be saved`).toBe("16 Dec");
  });
});
