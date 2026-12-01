// Adversary v2 (10237be): a saved draft survives its invoice opening, and the next New invoice puts it back.
//
// Promise (brief spec 3): "a draft is forgotten once its invoice opens" and "the next New invoice on an empty form for the
// same account restores it".
// NewInvoice (src/app/invoices/new-invoice.tsx) forgets the draft only in the render where `sent && busy === null &&
// notice !== null && tone === "good"`. `sent` is cleared by close(), which the sheet's X, Escape (a native <dialog>) and a
// backdrop click all call, and the sheet stays open and closable while the passkey prompt and the network answer. So a
// person who sends the form and closes the sheet before the answer comes back gets the invoice opened on chain, the form
// cleared, and the old draft of the same details still stored: the next "New invoice" on the empty form restores it and one
// more press of "Create pay link" bills the client twice.
// Real: the real NewInvoice and SaveDraft; React's state is a per-position store re-read on each render (the repo's page
// tests fake hooks by call position), localStorage is the repo's in-memory one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "./browser-storage";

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

describe("adversary v2: a draft is forgotten once its invoice opens", () => {
  for (const closes of [false, true]) {
  it(closes ? "closing the sheet while the invoice is opening does not leave the draft to be restored" : "control: with the sheet left open the draft is forgotten", async () => {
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
    const { localStorage } = memoryStorage();
    vi.stubGlobal("window", { localStorage, location: { hash: "" } });
    const nv = await import("../src/app/invoices/new-invoice");

    const restored: unknown[] = [];
    const typed = { account: "A", amount: "150", client: "Ada Ltd", description: "Logo", restore: (d: unknown) => void restored.push(d) };
    const empty = { ...typed, amount: "", client: "", description: "" };
    let props = { busy: null as string | null, notice: null as string | null, noticeClass: "msg", tone: "bad", draft: typed, children: null };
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

    // 1. The person types the form and taps Save draft.
    at = 0;
    const save = find(nv.SaveDraft({ f: typed }), (el) => el.type === "button" && text(el) === "Save draft");
    (save.props!.onClick as () => void)();
    expect(localStorage.getItem("caracal.invoiceDraft.A")).not.toBeNull();

    // 2. Create pay link: the form is sent, the passkey prompt is open (busy).
    let tree = render();
    (find(tree, (el) => typeof el.props?.onSubmitCapture === "function").props!.onSubmitCapture as () => void)();
    props = { ...props, busy: "Opening the invoice on Stellar. Approve it with your passkey." };
    tree = render();

    // 3. They close the sheet (its X; Escape and the backdrop call the same close) before the answer comes back.
    if (closes) {
      (find(tree, (el) => el.props?.["aria-label"] === "Close").props!.onClick as () => void)();
      render();
    }

    // 4. The invoice opens on chain: the page announces it, clears the form and sets its good notice.
    nv.announceOpened({ link: "https://caracal.test/pay/C/ab", amount: "150.00", client: "Ada Ltd", dueOn: nv.chosenDueOn() });
    props = { ...props, busy: null, notice: "Invoice opened. Copy its pay link below and send it to your client.", tone: "good", draft: empty };
    render();

    // 5. The next New invoice, on the empty form.
    tree = render();
    (find(tree, (el) => el.type === "button" && text(el).includes("New invoice")).props!.onClick as () => void)();

    expect(restored).toEqual([]);
    expect(localStorage.getItem("caracal.invoiceDraft.A")).toBeNull();
  });
  }
});
