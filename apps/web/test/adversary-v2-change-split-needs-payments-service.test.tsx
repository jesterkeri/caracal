// Adversary v2 (257ef98): the split page's only way to change the split is "Change your split", a link to /money#split.
// The split page itself needs only the chain read, but Money draws no tab, and so no slider, until the payments service
// (POST /money/earnings) has also answered, and shows only "This did not load" when it fails or reports it unavailable.
// So while Caracal's payments service is down (or the payments read is slow, up to 2 minutes: use-money.ts
// EARNINGS_TIMEOUT_MS), the person who follows the split page's link lands on a page with no slider and cannot change the split.
// At e2a7bf3 the split page changed the split from its own form, from the chain read alone.
//
// Spec: the brief's "default /split: 'Change your split' (to Money's slider, /money#split)" and "/money#split opens Money's
// Savings tab with the slider open and scrolled to"; "only the slider is needed for changing split".
// Real: MoneyPage to static markup (its own hooks, fixed useMoney) with window.location.hash "#split" as the link leaves it.
// Faked: the useMoney hook (fixed state), today's date, the snackbar.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import MoneyPage from "../src/app/money/page";
import { EMPTY_PLANS } from "../src/lib/money/plans";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/lib/money/use-today", () => ({ useLagosToday: () => "2026-11-30", useGreeting: () => "Good evening" }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

afterEach(() => vi.unstubAllGlobals());

const WALLET = "CWALLETV2SPLITLINKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
const present = { kind: "present", split: "CSPLITV2", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };
const base = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: present },
  plans: { ok: true, plans: EMPTY_PLANS },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};
const okEarnings = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITV2", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };

/** Money as the split page's "Change your split" link opens it. */
function moneyAtSplitLink(earnings: unknown): string {
  state.money = { ...base, earnings };
  vi.stubGlobal("window", { location: { hash: "#split", search: "" } });
  return renderToStaticMarkup(<MoneyPage />);
}

describe("Change your split (/money#split) when the payments service cannot answer", () => {
  it("control: with the payments read in, the slider is on the page and open", () => {
    const html = moneyAtSplitLink(okEarnings);
    expect(html).toContain('id="split-btn"');
    expect(html).toMatch(/aria-expanded="true"/);
  });
  it("the payments read failed: the slider is still reachable, because the split page needs only the chain", () => {
    const html = moneyAtSplitLink({ kind: "failed", message: "Your payments could not be read just now." });
    expect(html, "no slider: the split page's only way to change the split leads to a page that cannot change it").toContain('id="split-btn"');
  });
  it("the payments service reports itself unavailable: the slider is still reachable", () => {
    const html = moneyAtSplitLink({ kind: "read", outcome: { status: "unavailable", message: "Caracal's payments service is not answering." } });
    expect(html).toContain('id="split-btn"');
  });
});
