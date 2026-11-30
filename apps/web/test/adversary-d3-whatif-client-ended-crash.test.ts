// Adversary d3 (3): the Earnings tab crashes (a TypeError while rendering, so the whole Money page goes blank) when the
// person has chosen a client under "What if a regular client stopped?" and that client then stops being a regular,
// not-ended one: marked as ended from the Income sources card or its sheet, changed to a project, or changed in
// another tab (the storage event re-reads the plans).
//
// Promises: app/money/page.tsx header, "nothing on the page is guessed" and the pass's goal 5, "a page ... crashes ...
// for data a person or the network could produce". earnings-tab.tsx keeps the choice in `whatIf` state and writes
// `who(regs.find((p) => p.from === whatIf) ?? regs[0]!)`; with that client gone from `regs` and no other regular
// client, `regs[0]` is undefined and `who(undefined)` reads `.from` of undefined.
//
// Real: EarningsTab (through the d1 harness), lib/money/derive (paysOf, payersOf), lib/money/math. Faked: React's
// useState (slot list).
import { describe, expect, it, vi } from "vitest";
import { EarningsTab, type EarningsProps } from "../src/app/money/earnings-tab";
import { paysOf, payersOf } from "../src/lib/money/derive";
import type { EarningPayment } from "../src/lib/money/earnings";
import type { Plans, Source } from "../src/lib/money/plans";
import { find, mount, text } from "./adversary-d1-harness";

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});

const CLIENT = "GCLIENTD3WHATIFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TODAY = "2026-11-29";
const rate = { rate: "1500", day: TODAY };

const payment = (id: string, date: string): EarningPayment => ({
  id,
  txHash: `tx${id}`,
  date,
  occurredAt: `${date}T10:00:00Z`,
  amount: "100.0000000",
  goal: "20.0000000",
  tax: "10.0000000",
  from: CLIENT,
  invoiceRef: `INV-${id}`,
  rate,
});

const pays = paysOf([payment("1", "2026-10-10"), payment("2", "2026-11-10")]);
const plans: Plans = { goals: [], gi: 0, bills: [{ id: "b1", name: "Rent", kobo: BigInt(60_000_000), every: "month", due: "2026-12-01" }], subs: [], sources: {} };

const propsWith = (sources: Record<string, Source>): EarningsProps & { okd: (from: string) => string | undefined } => ({
  today: TODAY,
  rate,
  pays,
  payers: payersOf(pays, sources, TODAY),
  plans,
  spendUnits: BigInt(500_000_000),
  goalUnits: BigInt(100_000_000),
  complete: true,
  coverageFrom: "2026-01-01T00:00:00Z",
  onPayment: () => {},
  onSource: () => {},
  onWatch: () => {},
  okd: () => undefined,
});

/** The tab, with the "What if" chip set to the client, as the person taps it. */
function pickClient(props: ReturnType<typeof propsWith>) {
  const render = mount(EarningsTab as unknown as (p: unknown) => unknown, props);
  let tree = render();
  const which = find(tree, (e) => typeof e.type === "function" && (e.type as { name: string }).name === "Chips" && e.props.label === "Which client stops")!;
  (which.props.onChange as (v: string) => void)(CLIENT);
  tree = render();
  return { render, tree };
}

describe("adversary d3: choosing a client under 'What if a regular client stopped?' and then ending them", () => {
  it("control: with the client regular, the answer names them", () => {
    const { tree } = pickClient(propsWith({ [CLIENT]: { kind: "regular" } }));
    expect(text(tree)).toContain("Without GCLI…AAAA, your regular income is about");
  });

  it("control: a client ended before any choice is made renders", () => {
    const render = mount(EarningsTab as unknown as (p: unknown) => unknown, propsWith({ [CLIENT]: { kind: "regular", ended: true } }));
    expect(() => render()).not.toThrow();
  });

  it("marking the chosen client as ended does not crash the tab", () => {
    const props = propsWith({ [CLIENT]: { kind: "regular" } });
    const { render } = pickClient(props);
    // The person opens the client's sheet and presses "Mark as ended": the plans change, the tab stays mounted.
    Object.assign(props, propsWith({ [CLIENT]: { kind: "regular", ended: true } }));
    expect(() => render()).not.toThrow();
  });
});
