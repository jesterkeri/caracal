// Adversary d7 (2): Profile says "Signed in with Google" (a chip under the heading) whatever the sign-in check found.
// app/profile/page.tsx draws the chip unconditionally. While the check is still running (who.kind "checking") the
// card reads "Checking your sign-in" with the chip "Signed in with Google" beside it, and when the check could not be
// finished (who.kind "problem" with SIGN_IN_UNCHECKED, "Caracal could not verify your sign-in") the heading falls back
// to "Signed in" and the chip still says "Signed in with Google", under the red message that says the opposite.
//
// Promise: standing product rule "a page never claims what it does not know" (task spec), and use-money.ts, which
// names this state SIGN_IN_UNCHECKED. A fix draws the chip (and the "Signed in" fallback heading) only once the
// sign-in is known (who.kind "ready" or "no-wallet"), and passes this test.
//
// Real: ProfilePage (run as a function through the d1 harness). Faked: React's useState (slot list), the useMoney hook
// (fixed state), the theme, currency and snackbar hooks.
import { describe, expect, it, vi } from "vitest";
import ProfilePage from "../src/app/profile/page";
import { SIGN_IN_UNCHECKED } from "../src/lib/money/use-money";
import { mount, text } from "./adversary-d1-harness";

const state = vi.hoisted(() => ({ money: null as unknown }));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const { fakeUseState } = await import("./adversary-d1-harness");
  return { ...real, useState: fakeUseState };
});
vi.mock("@/lib/money/use-money", async (orig) => {
  const real = await orig<typeof import("@/lib/money/use-money")>();
  return { ...real, useMoney: () => state.money };
});
vi.mock("@/components/ui", async (orig) => {
  const real = await orig<typeof import("@/components/ui")>();
  return { ...real, useToast: () => [null, () => {}], useTheme: () => ["system", () => {}], useDisplayCurrency: () => ["ngn", () => {}] };
});

const WALLET = "CWALLETD7PROFILECLAIMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const loading = { kind: "loading" } as const;

function profile(who: unknown): string {
  state.money = { who, split: loading, earnings: loading, plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } }, taxSeen: null, savePlans: () => true, retry: () => {} };
  return text(mount(ProfilePage, {})());
}

describe("adversary d7: Profile claims a sign-in only when it knows it", () => {
  it("control: a verified sign-in reads its email and 'Signed in with Google'", () => {
    const t = profile({ kind: "ready", account: { id: "u1", email: "ada@example.com" }, wallet: WALLET });
    expect(t).toContain("ada@example.com");
    expect(t).toContain("Signed in with Google");
  });

  it("while the sign-in is being checked it does not say 'Signed in with Google'", () => {
    const t = profile({ kind: "checking" });
    expect(t).toContain("Checking your sign-in");
    expect(t).not.toContain("Signed in with Google");
  });

  it("when the sign-in could not be verified it does not say 'Signed in' under the message that says so", () => {
    const t = profile({ kind: "problem", message: SIGN_IN_UNCHECKED });
    expect(t).toContain("could not verify your sign-in");
    expect(t).not.toContain("Signed in with Google");
  });
});
