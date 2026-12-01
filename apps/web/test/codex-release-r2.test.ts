// Codex release R2 (REVISE at 4684135).
// #1: newer tax answers that cannot be kept (too long, a write that throws, or one that does not read back) must not leave
//     older answers to be restored and estimated from on the next visit.
// #2: the "Pay link ready" stage's Copy link and Share read the invoice again at the press, as the detail pane does: a link
//     another tab saw paid or cancelled, or with a cancellation pending, is not handed over.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readTaxAnswers, writeTaxAnswers } from "../src/lib/tax/answers";

const mem = () => {
  const m = new Map<string, string>();
  return { m, failWrites: false, getItem: (k: string) => m.get(k) ?? null, setItem(k: string, v: string) { if (this.failWrites) throw new Error("QuotaExceededError"); m.set(k, v); }, removeItem: (k: string) => void m.delete(k) };
};
const OLD = { scope: "all" as const, elsewhere: "", rent: "600000" };

describe("Codex release R2 #1: an older tax answer is never left behind a newer one", () => {
  it("an oversized newer answer removes the older record", () => {
    const s = mem();
    writeTaxAnswers(s, "W", 2026, OLD);
    expect(readTaxAnswers(s, "W", 2026)).toEqual(OLD);
    writeTaxAnswers(s, "W", 2026, { scope: "all", elsewhere: "", rent: "0".repeat(41) });
    expect(readTaxAnswers(s, "W", 2026)).toBeNull();
  });
  it("a write that throws removes the older record", () => {
    const s = mem();
    writeTaxAnswers(s, "W", 2026, OLD);
    s.failWrites = true;
    writeTaxAnswers(s, "W", 2026, { scope: "all", elsewhere: "", rent: "0" });
    expect(readTaxAnswers(s, "W", 2026)).toBeNull();
  });
  it("a write that does not read back removes the older record", () => {
    const s = mem();
    writeTaxAnswers(s, "W", 2026, OLD);
    const stuck = { ...s, setItem: () => {} };
    writeTaxAnswers(stuck, "W", 2026, { scope: "all", elsewhere: "", rent: "0" });
    expect(readTaxAnswers(s, "W", 2026)).toBeNull();
  });
});

type El = { type?: unknown; props?: Record<string, unknown> };
function walk(node: unknown, f: (el: El) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, f));
  if (typeof node !== "object" || node === null) return;
  f(node as El);
  walk((node as El).props?.children, f);
}
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join("") : typeof n === "string" || typeof n === "number" ? String(n) : typeof n === "object" && n !== null ? text((n as El).props?.children) : "");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("react");
  vi.resetModules();
});

describe("Codex release R2 #2: Pay link ready checks the invoice again before handing its link over", () => {
  for (const how of ["Copy link", "Share"] as const) {
    it(`${how} on an invoice another tab saw cancelled hands nothing over and says why`, async () => {
      const store: unknown[] = [];
      let at = 0;
      vi.doMock("react", async () => {
        const actual = await vi.importActual<typeof import("react")>("react");
        const useState = (init: unknown) => {
          const i = at++;
          if (!(i in store)) store[i] = init;
          return [store[i], (v: unknown) => void (store[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(store[i]) : v)];
        };
        return { ...actual, default: actual, useState, useEffect: () => {} };
      });
      const handed: string[] = [];
      vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void handed.push(t) }, share: async (d: { url: string }) => void handed.push(d.url) });
      vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: { hash: "" } });
      const nv = await import("../src/app/invoices/new-invoice");
      const draft = { account: "A", amount: "150", client: "Ada", description: "", restore: () => {} };
      const heldBack = (split: string, ref: string) => (split === "CSPLIT" && ref === "ab" ? "This invoice was cancelled. Its pay link no longer works." : null);
      let props = { busy: null as string | null, notice: null as string | null, noticeClass: "msg", tone: "bad", draft, children: null, heldBack };
      const render = () => {
        at = 0;
        return nv.NewInvoice(props);
      };
      const find = (tree: unknown, pick: (el: El) => boolean): El => {
        let hit: El | null = null;
        walk(tree, (el) => {
          if (!hit && pick(el)) hit = el;
        });
        if (!hit) throw new Error("element not found");
        return hit;
      };
      let tree = render();
      (find(tree, (el) => typeof el.props?.onSubmitCapture === "function").props!.onSubmitCapture as () => void)();
      props = { ...props, busy: "Opening the invoice on Stellar. Approve it with your passkey." };
      render();
      nv.announceOpened({ link: "https://caracal.test/pay/CSPLIT/ab", amount: "150.00", client: "Ada", dueOn: "2026-12-15", split: "CSPLIT", ref: "ab" });
      props = { ...props, busy: null, notice: "Invoice opened.", tone: "good", draft: { ...draft, amount: "", client: "" } };
      render();
      tree = render();
      expect(text(tree)).toContain("Pay link ready");
      (find(tree, (el) => el.type === "button" && text(el).includes(how)).props!.onClick as () => void)();
      await Promise.resolve();
      tree = render();
      expect(handed).toEqual([]);
      expect(text(tree)).toContain("This invoice was cancelled");
    });
  }
});
