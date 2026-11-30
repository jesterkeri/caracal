"use client";

// Profile (design/site/profile.html): who is signed in, the wallet, security, the split, and the app's settings.
// The split is changed in Money (the design moved it there); this page links to it. Left out: the passkey's created
// and last-used dates and "Add another passkey" (Caracal does not keep or offer them yet), so nothing here is invented.

import { useState } from "react";
import "../money/money.css";
import { Icon, type IconId } from "@/components/icons";
import { useDisplayCurrency, useTheme, useToast, type Theme } from "@/components/ui";
import { useMoney } from "@/lib/money/use-money";
import { bpsText } from "@/lib/split/amounts";
import { explorerLink } from "@/lib/stellar/config";
import { getKit } from "@/lib/stellar/kit";
import { SIGN_OUT_FAILED, browserStore, endSupabaseSession, signOutEverywhere } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";

function Row({ icon, tone = "", title, sub, end }: { icon: IconId; tone?: string; title: string; sub?: React.ReactNode; end?: React.ReactNode }) {
  return (
    <div className="mo-li">
      <span className={`mo-lic ${tone}`}>
        <Icon id={icon} className="ic-sm" />
      </span>
      <span className="mo-lt">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
      {end}
    </div>
  );
}

export default function ProfilePage() {
  const { who, split } = useMoney({ earnings: false });
  const [theme, setTheme] = useTheme();
  const [cur, setCur] = useDisplayCurrency();
  const [about, setAbout] = useState(false);
  const [asking, setAsking] = useState(false);
  const [out, setOut] = useState<{ kind: "idle" } | { kind: "going" } | { kind: "failed" }>({ kind: "idle" });
  const [snack, toast] = useToast();
  const loaded = split.kind === "read" ? split.loaded : null;
  const config = loaded?.kind === "present" ? loaded.config : null;
  const email = who.kind === "ready" || who.kind === "no-wallet" ? who.account.email : null;

  async function signOut() {
    setOut({ kind: "going" });
    try {
      await signOutEverywhere(browserStore, getKit(), () => endSupabaseSession(supabaseBrowser().auth));
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      setOut({ kind: "failed" });
      return;
    }
    window.location.replace("/signin");
  }

  const pick = (label: string, opts: [string, string, React.ReactNode][], value: string, set: (v: string) => void) => (
    <span className="mo-chips" role="group" aria-label={label}>
      {opts.map(([k, l, pv]) => (
        <button key={k} type="button" className="mo-chip" aria-pressed={value === k} onClick={() => set(k)}>
          {pv}
          {l}
        </button>
      ))}
    </span>
  );

  return (
    <main className="page mo-page">
      <h1 className="h1">Profile</h1>

      <section className="card flex flex-col items-center gap-2 text-center" aria-label="Your account">
        <span className="avatar-dot" aria-hidden="true" style={{ width: 64, height: 64, fontSize: "1.25rem" }}>
          {email ? Array.from(email).slice(0, 2).join("").toUpperCase() : <Icon id="i-profile" className="ic" />}
        </span>
        <p className="h2">{who.kind === "checking" ? "Checking your sign-in" : who.kind === "problem" ? "Sign-in not checked" : (email ?? "Signed in")}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {/* Only once the sign-in is known (adversary d7). */}
          {(who.kind === "ready" || who.kind === "no-wallet") && <span className="chip">Signed in with Google</span>}
          <span className="badge-testnet">Test money</span>
        </div>
      </section>

      {who.kind === "problem" && <p className="msg msg-bad">{who.message}</p>}

      <div className="mo-panel">
        <div className="mo-col">
          <section className="flex flex-col gap-2" aria-labelledby="h-wallet">
            <h2 className="h3" id="h-wallet">
              Wallet
            </h2>
            <div className="card flex flex-col gap-1">
              {who.kind === "ready" ? (
                <Row
                  icon="i-wallet"
                  tone="green"
                  title="Wallet address"
                  sub={
                    <>
                      <span className="addr num" title={who.wallet}>
                        {who.wallet.slice(0, 4)} {who.wallet.slice(4, 8)} … {who.wallet.slice(-4)}
                      </span>
                      <br />
                      {/* Only a deposit into the split contract is split and shown in Money, so this address is not where
                          to be paid (adversary d26). */}
                      Your passkey wallet, on Stellar testnet. A payment counts when it goes into your split; USDC sent straight to this address is not split or shown in Money.
                    </>
                  }
                  end={
                    <span className="flex gap-1.5">
                      <button
                        className="mo-x"
                        type="button"
                        aria-label="Copy wallet address"
                        onClick={() =>
                          navigator.clipboard?.writeText(who.wallet).then(
                            () => toast("Wallet address copied."),
                            () => toast("Could not copy. Select the address on your wallet page instead."),
                          ) ?? toast("Could not copy. Select the address on your wallet page instead.")
                        }
                      >
                        <Icon id="i-copy" className="ic-sm" />
                      </button>
                      <a className="mo-x" href={explorerLink("contract", who.wallet)} target="_blank" rel="noopener noreferrer" aria-label="View wallet on Stellar Expert (opens in a new tab)">
                        <Icon id="i-out" className="ic-sm" />
                      </a>
                    </span>
                  }
                />
              ) : (
                <Row
                  icon="i-wallet"
                  tone="green"
                  title="Wallet"
                  sub={
                    who.kind === "no-wallet" ? (
                      <>
                        Not connected on this browser.{" "}
                        <a className="link" href="/wallet">
                          Open your wallet page
                        </a>
                      </>
                    ) : who.kind === "checking" ? (
                      "Reading your wallet"
                    ) : (
                      "Could not be read just now"
                    )
                  }
                />
              )}
              <Row icon="i-bolt" tone="brown" title="Network fees" sub="Caracal pays them, so you never buy crypto for fees" />
            </div>
          </section>

          <section className="flex flex-col gap-2" aria-labelledby="h-sec">
            <h2 className="h3" id="h-sec">
              Security
            </h2>
            <div className="card flex flex-col gap-1">
              <Row icon="i-key" title="Passkey on this device" sub="It signs everything that moves money in your wallet" end={who.kind === "ready" ? <span className="chip chip-good">Active</span> : undefined} />
            </div>
            <p className="mo-note">Only your passkey can move money in this wallet. Caracal never holds your money or keys, and there is no seed phrase to write down.</p>
          </section>

          <section className="flex flex-col gap-2" aria-labelledby="h-money">
            <h2 className="h3" id="h-money">
              Money
            </h2>
            <div className="card">
              <a className="mo-li" href="/money#savings">
                <span className="mo-lic green">
                  <Icon id="i-pie" className="ic-sm" />
                </span>
                <span className="mo-lt">
                  <b>Your split</b>
                  <span>
                    {config
                      ? `Tax ${bpsText(config.taxBps)}%, Goal ${bpsText(config.goalBps)}%, Spend ${bpsText(10_000 - config.taxBps - config.goalBps)}%. Change it in Money`
                      : loaded?.kind === "absent"
                        ? "Not set up yet. Set it up in Money"
                        : split.kind === "loading" && who.kind === "ready"
                          ? "Reading your split"
                          : "Change it in Money"}
                  </span>
                </span>
                <span className="mo-chev" aria-hidden="true">
                  <Icon id="i-chev" className="ic-sm" />
                </span>
              </a>
            </div>
          </section>
        </div>

        <div className="mo-col">
          <section className="flex flex-col gap-2" aria-labelledby="h-app">
            <h2 className="h3" id="h-app">
              App
            </h2>
            <div className="card flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <Row icon="i-palette" tone="brown" title="Appearance" />
                {pick(
                  "Appearance",
                  [
                    ["light", "Light", <Icon key="i" id="i-sun" className="ic-sm" />],
                    ["dark", "Dark", <Icon key="i" id="i-moon" className="ic-sm" />],
                    ["system", "Auto", <Icon key="i" id="i-auto" className="ic-sm" />],
                  ],
                  theme,
                  (v) => setTheme(v as Theme),
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Row icon="i-money" tone="green" title="Show amounts in" sub="Across Caracal. Tax is still worked out in naira" />
                {pick(
                  "Show amounts in",
                  [
                    ["ngn", "Naira", null],
                    ["usdc", "USDC", null],
                  ],
                  cur,
                  (v) => setCur(v as "ngn" | "usdc"),
                )}
              </div>
              <div>
                <button className="mo-li" type="button" aria-expanded={about} aria-controls="about-body" onClick={() => setAbout(!about)}>
                  <span className="mo-lic">
                    <Icon id="i-info" className="ic-sm" />
                  </span>
                  <span className="mo-lt">
                    <b>About Caracal</b>
                    <span>Version 0.1, test version</span>
                  </span>
                  <span className="mo-chev" aria-hidden="true">
                    <Icon id="i-chev" className="ic-sm" />
                  </span>
                </button>
                <div id="about-body" hidden={!about} className="flex flex-col gap-2 small px-2 pb-2">
                  <p>
                    <b>Caracal never holds your money or your keys.</b> Your wallet is a smart wallet on Stellar that only your passkey controls. Caracal shows what your money is for, and covers network fees so you never need to buy crypto for them.
                  </p>
                  <p>
                    <b>This is a test version</b> on Stellar testnet with test money, so nothing here is real naira or real dollars.
                  </p>
                </div>
              </div>
              {(who.kind === "ready" || who.kind === "no-wallet" || who.kind === "problem") && (
                <div>
                  <button className="mo-li" type="button" aria-expanded={asking} aria-controls="so-box" onClick={() => setAsking(!asking)}>
                    <span className="mo-lic">
                      <Icon id="i-logout" className="ic-sm" />
                    </span>
                    <span className="mo-lt">
                      <b>Sign out</b>
                    </span>
                  </button>
                  <div id="so-box" hidden={!asking} className="flex flex-col gap-3 small px-2 pb-2">
                    <p>
                      <b>Sign out of Caracal on this device?</b> Your money stays in your wallet. To get back in, sign in with Google and use your passkey.
                    </p>
                    {out.kind === "failed" && <p className="msg msg-bad">{SIGN_OUT_FAILED}</p>}
                    <div className="mo-btns">
                      <button className="btn btn-secondary btn-sm" type="button" onClick={() => setAsking(false)} disabled={out.kind === "going"}>
                        Stay signed in
                      </button>
                      <button className="btn btn-primary btn-sm" type="button" onClick={signOut} disabled={out.kind === "going"}>
                        {out.kind === "going" ? "Signing out..." : "Sign out"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
      {snack}
    </main>
  );
}
