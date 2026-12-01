// Adversary p25 (3a89ee3): Profile > Wallet shows the wallet address cut to "CWAL LETP ... AAAA" and puts the whole address
// only in the span's `title` attribute (profile/page.tsx, `<span className="num wa" title={who.wallet}>`). A title shows only
// on a mouse hover: a sighted touch user and a sighted keyboard user (the span takes no focus) cannot read the middle of the
// address on screen, and a screen reader is not reliably given a title on a span. The Copy and Stellar Expert buttons move the
// address elsewhere, but nothing on the page draws it in full. (651a990 had the same title; the port's rule is that a fact a
// mouse user reads must be readable on screen by a touch or keyboard user.)
//
// Promise: docs/decisions.md 2026-12-01 "Codex design 1:1 R2" ("A tip the design shows only on hover cannot be the only place a
// figure is on screen") and "Adversary p24" ("Same rule as Codex R2, applied to Home"): the rule was applied to chart tips on Home
// and Money only.
//
// Real: ProfilePage to static markup. Faked: the useMoney hook (a signed-in account with a wallet) and the snackbar. The check
// reads text nodes only (tags and their attributes, so title and aria-label, are stripped).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ProfilePage from "../src/app/profile/page";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("@/lib/money/use-money", () => ({ useMoney: () => state.money }));
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}] };
});

const WALLET = "CWALLETP25PROFILETITLEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMIDDLE";
state.money = {
  who: { kind: "ready", account: { id: "u1", email: "a@example.com" }, wallet: WALLET },
  split: { kind: "read", loaded: { kind: "absent" } },
  earnings: { kind: "idle" },
  plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
  taxSeen: null,
  savePlans: () => true,
  retry: () => {},
};

const html = renderToStaticMarkup(<ProfilePage />);
const onScreenText = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, "");

describe("adversary p25: Profile's wallet address is readable without a mouse", () => {
  // Changed by the caller after the fix (disclosed in docs/decisions.md, Adversary p25): this control pinned the hover title and
  // the shortened form, the defect itself, which no fix can keep while the next assertion passes. It now checks only that the
  // test reads the Wallet address row of a signed-in account with this wallet.
  it("control: the Wallet address row is drawn for this wallet", () => {
    expect(onScreenText).toContain("Walletaddress");
    expect(html).toContain(WALLET.slice(0, 4));
  });

  it("the whole address is text on the page, not only in the span's hover title", () => {
    expect(onScreenText).toContain(WALLET);
  });
});
