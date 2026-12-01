// Adversary v3 (4744c53): the split page's only way to change the split is "Change your split", a link to /money#split.
// The slider needs only the chain's read of the split, but Money draws it only on a tab, and when this browser's saved
// plans (goals, bills, subscriptions) are damaged Money shows only "Your plans could not be read" with Clear: no tab and
// no slider. So a person with a damaged plans record follows the split page's link to a page that cannot change the split.
// At e2a7bf3 the split page changed the split from its own form, which never read the plans.
//
// Spec: "split should only have split"; "only the slider is needed for changing split"; brief: "/money#split opens Savings
// with the split slider open", "the slider is offered ... whenever the chain read has the split".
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

const WALLET = "CWALLETV3SPLITLINKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const U = (usdc: number) => BigInt(usdc) * BigInt(10_000_000);
const rate = { rate: "1500.00", day: "2026-11-30" };
const present = { kind: "present", split: "CSPLITV3", ledger: 100, pots: { tax: U(10), goal: U(20), spend: U(70) }, config: { owner: WALLET, token: "CUSDC", taxBps: 1000, goalBps: 2000 } };
const okEarnings = { kind: "read", outcome: { status: "ok", splitContract: "CSPLITV3", payments: [], today: rate, coverage: { fromLedger: 1, from: "2026-01-01T00:00:00Z", toLedger: 2, to: "2026-11-30T00:00:00Z" }, complete: true } };
const base = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: present },
  earnings: okEarnings,
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

function moneyAtSplitLink(plans: unknown): string {
  state.money = { ...base, plans };
  vi.stubGlobal("window", { location: { hash: "#split", search: "" } });
  return renderToStaticMarkup(<MoneyPage />);
}

describe("Change your split (/money#split) when the saved plans cannot be read", () => {
  it("control: with readable plans, the slider is on the page and open", () => {
    const html = moneyAtSplitLink({ ok: true, plans: EMPTY_PLANS });
    expect(html).toContain('id="split-btn"');
    expect(html).toMatch(/aria-expanded="true"/);
  });
  it("damaged plans: the slider is still reachable, because the split needs only the chain", () => {
    const html = moneyAtSplitLink({ ok: false, reason: "unreadable" });
    expect(html, "the split page's only way to change the split leads to a page with no slider").toContain('id="split-btn"');
  });
});
