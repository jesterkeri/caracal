// Adversary d26 (2): Profile labels the passkey wallet's own address "Where clients pay you", but a payment only
// counts (is shared between Tax, Goal and Spend, and shown on Money) when it is made into the person's split contract.
//
// app/profile/page.tsx, the "Wallet address" row: it shows `who.wallet` (the passkey smart wallet) with the line
// "Where clients pay you, on Stellar testnet" and a copy button that copies `who.wallet`. The split contract is a
// different address (lib/stellar/split-address.ts splitAddressFor: derived from the wallet and a salt), and it is the
// one that takes a payment: contracts/split/src/lib.rs `deposit(from, amount, invoice_ref)` splits it and records it,
// and lib/money/earnings.ts reads only that contract's recorded payments. USDC a client sends to the wallet address is
// in no pot, is no payment on Money, and is in no tax estimate. A person who copies the address Profile calls the place
// clients pay and gives it to a client loses all of that, with no word from the page.
//
// Promise: task spec ("A freelancer's payments land in their split contract"; standing rule "a page never claims what it
// does not know"); app/money/page.tsx header ("Money shows what your split contract receives"). A fix either does not say
// clients pay this address, or shows (and copies) the split contract's address there; both pass this test. The control
// (the row still shows the wallet and the signed-in account) passes either way.
//
// Real: ProfilePage (run as a function through the d1 harness), lib/stellar/split-address. Faked: React's useState, the
// useMoney hook (fixed state), the theme, currency and snackbar hooks, the clipboard.
import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import ProfilePage from "../src/app/profile/page";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { all, mount, text, type El } from "./adversary-d1-harness";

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

// A real passkey-wallet-shaped contract address, built with the repo's own StrKey dependency.
const WALLET = StrKey.encodeContract(Buffer.alloc(32, 7));
const SPLIT = splitAddressFor(WALLET);

function profile() {
  state.money = {
    who: { kind: "ready", account: { id: "u1", email: "ada@example.com" }, wallet: WALLET },
    split: { kind: "loading" },
    earnings: { kind: "loading" },
    plans: { ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } },
    taxSeen: null,
    savePlans: () => true,
    retry: () => {},
  };
  return mount(ProfilePage, {})();
}

/** Every string a tree carries in its text, its title and its aria-label, so an address is found wherever it is put. */
function words(n: unknown): string {
  return text(n) + all(n).map((e: El) => [e.props.title, e.props["aria-label"]].filter((v) => typeof v === "string").join(" ")).join(" ");
}

describe("adversary d26: Profile does not send clients to an address that takes no payment", () => {
  it("control: a signed-in account with a wallet shows its email and the wallet's address", () => {
    const out = profile();
    expect(text(out)).toContain("ada@example.com");
    expect(words(out)).toContain(WALLET);
    expect(SPLIT).not.toBe(WALLET);
  });

  it("says clients pay the wallet's address only if it names the split contract's address instead", () => {
    const out = profile();
    const claimsClientsPay = /clients pay/i.test(text(out));
    // Either the page does not make the claim, or the address it shows for it is the split contract's (title carries it in full).
    const showsSplitAddress = words(out).includes(SPLIT);
    expect(!claimsClientsPay || showsSplitAddress, `Profile says clients pay ${WALLET.slice(0, 8)}... (the wallet) and never shows the split contract ${SPLIT.slice(0, 8)}...`).toBe(true);
  });
});
