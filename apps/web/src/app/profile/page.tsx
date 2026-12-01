"use client";

// Profile (design/site/profile.html): who is signed in, the wallet, security, the split, and the app's settings.
// The split is changed in Money (the design moved it there); this page links to it. Left out: the passkey's created
// and last-used dates and "Add another passkey" (Caracal does not keep or offer them yet), so nothing here is invented.

import { useState } from "react";
import "@/styles/design/profile.css";
import "@/styles/design/bridge-profile.css";
import { Ic } from "@/components/design/parts";
import { FiddlePaws, ProfileAvatar, ProfileCat } from "@/components/design/profile-parts";
import { MeInitials, MeName } from "@/components/design/me-parts";
import { useDisplayCurrency, useTheme, useToast, type Theme } from "@/components/ui";
import { useMoney } from "@/lib/money/use-money";
import { bpsText } from "@/lib/split/amounts";
import { explorerLink } from "@/lib/stellar/config";
import { getKit } from "@/lib/stellar/kit";
import { SIGN_OUT_FAILED, browserStore, endSupabaseSession, signOutEverywhere } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";

/** One row of the design's segmented list: a shape with its icon, the title and line, and what sits at the end. */
function Row({ shape, tone, icon, title, sub, end }: { shape: string; tone: string; icon: string; title: string; sub?: React.ReactNode; end?: React.ReactNode }) {
  return (
    <li className="li">
      <span className={`lic ${shape} ${tone}`}>
        <Ic id={icon} />
      </span>
      <span className="lt">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
      {end}
    </li>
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

  /** The design's swatch buttons (.thm): a preview disc and its label; the chosen one is green. */
  const pick = (label: string, opts: [string, string, string, React.ReactNode][], value: string, set: (v: string) => void) => (
    <span className="thm" role="group" aria-label={label}>
      {opts.map(([k, l, pv, icon]) => (
        <button key={k} type="button" className="th" aria-pressed={value === k} onClick={() => set(k)}>
          <span className={`th-pv ${pv}`} aria-hidden="true">
            {icon}
          </span>
          <span className="th-lb">{l}</span>
        </button>
      ))}
    </span>
  );

  const ngnMark = <span className="ngn" aria-hidden="true">N</span>;

  return (
    <main className="main pf-glass" id="main" tabIndex={-1}>
      <div className="page-head">
        <div>
          <h1 id="title">Profile</h1>
        </div>
      </div>

      <div className="pf">
        <section className="me a-in" aria-label="Your account">
          <ProfileCat />
          <div className="me-card">
            <ProfileAvatar>{email ? <MeInitials email={email} /> : <Ic id="i-profile" cls="i" />}</ProfileAvatar>
            <MeName email={email} />
            <h2 className="me-name">{who.kind === "checking" ? "Checking your sign-in" : who.kind === "problem" ? "Sign-in not checked" : (email ?? "Signed in")}</h2>
            <div className="me-chips">
              {/* Only once the sign-in is known (adversary d7). */}
              {(who.kind === "ready" || who.kind === "no-wallet") && (
                <span className="m3-chip">
                  <Ic id="i-google" cls="i-xs" />
                  Signed in with Google
                </span>
              )}
              <span className="m3-chip brown">
                <i className="dot" aria-hidden="true" />
                Test money
              </span>
            </div>
          </div>
          <FiddlePaws />
        </section>

        <div className="pf-lists">
          {who.kind === "problem" && <p className="msg msg-bad">{who.message}</p>}

          <section className="grp a-in" aria-labelledby="h-wallet">
            <h2 className="sub" id="h-wallet">
              Wallet
            </h2>
            <ul className="list">
              {who.kind === "ready" ? (
                <li className="li">
                  <span className="lic shp-cookie c-green">
                    <Ic id="i-wallet" />
                  </span>
                  <span className="lt">
                    <b>Wallet address</b>
                    {/* The whole address, in groups of four that wrap: a shortened one with the rest in a hover title is unreadable on a phone or by keyboard (adversary p25) */}
                    <span className="num wa">
                      {/* Spaced by CSS, not by space characters, so the text (and a selected copy) is the address itself */}
                      {who.wallet.match(/.{1,4}/g)!.map((g, i) => (
                        <span key={i} className="wa-g">
                          {g}
                        </span>
                      ))}
                    </span>
                    {/* Only a deposit into the split contract is split and shown in Money, so this address is not where
                        to be paid (adversary d26). */}
                    <small>Your passkey wallet, on Stellar testnet. A payment counts when it goes into your split; USDC sent straight to this address is not split or shown in Money.</small>
                  </span>
                  <span className="le">
                    <button
                      className="ib sl"
                      type="button"
                      aria-label="Copy wallet address"
                      onClick={() =>
                        navigator.clipboard?.writeText(who.wallet).then(
                          () => toast("Wallet address copied."),
                          () => toast("Could not copy. Select the address on your wallet page instead."),
                        ) ?? toast("Could not copy. Select the address on your wallet page instead.")
                      }
                    >
                      <Ic id="i-copy" />
                    </button>
                    <a className="ib sl" href={explorerLink("contract", who.wallet)} target="_blank" rel="noopener noreferrer" aria-label="View wallet on Stellar Expert (opens in a new tab)">
                      <Ic id="i-out" />
                    </a>
                  </span>
                </li>
              ) : (
                <Row
                  shape="shp-cookie"
                  tone="c-green"
                  icon="i-wallet"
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
              <Row shape="shp-clover" tone="c-brown" icon="i-shield" title="Network fees" sub="Caracal pays them, so you never buy crypto for fees" />
            </ul>
          </section>

          <section className="grp a-in" aria-labelledby="h-sec">
            <h2 className="sub" id="h-sec">
              Security
            </h2>
            <ul className="list">
              <Row shape="shp-sunny" tone="c-ink" icon="i-key" title="Passkey on this device" sub="It signs everything that moves money in your wallet" end={who.kind === "ready" ? <span className="m3-badge">Active</span> : undefined} />
            </ul>
            <p className="grp-note">Only your passkey can move money in this wallet. Caracal never holds your money or keys, and there is no seed phrase to write down.</p>
          </section>

          <section className="grp a-in" id="split" aria-labelledby="h-money">
            <h2 className="sub" id="h-money">
              Money
            </h2>
            <div className="list">
              <a className="li sl" href="/money#savings">
                <span className="lic shp-clover c-green">
                  <Ic id="i-pie" />
                </span>
                <span className="lt">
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
                <Ic id="i-chev" cls="i-sm chev" />
              </a>
            </div>
          </section>

          <section className="grp a-in" aria-labelledby="h-app">
            <h2 className="sub" id="h-app">
              App
            </h2>
            <div className="list">
              <div className="li li-col">
                <span className="li-top">
                  <span className="lic shp-sunny c-brown">
                    <Ic id="i-palette" />
                  </span>
                  <span className="lt">
                    <b>Appearance</b>
                  </span>
                </span>
                {pick(
                  "Appearance",
                  [
                    ["light", "Light", "th-light", <Ic key="i" id="i-sun" />],
                    ["dark", "Dark", "th-dark", <Ic key="i" id="i-moon" />],
                    ["system", "Auto", "th-system", <Ic key="i" id="i-auto" />],
                  ],
                  theme,
                  (v) => setTheme(v as Theme),
                )}
              </div>
              <div className="li li-col">
                <span className="li-top">
                  <span className="lic shp-cookie c-green">
                    <Ic id="i-money" />
                  </span>
                  <span className="lt">
                    <b>Show amounts in</b>
                    <span>Across Caracal. Tax is still worked out in naira</span>
                  </span>
                </span>
                {pick(
                  "Show amounts in",
                  [
                    ["ngn", "Naira", "th-cur", ngnMark],
                    ["usdc", "USDC", "th-cur", "$"],
                  ],
                  cur,
                  (v) => setCur(v as "ngn" | "usdc"),
                )}
              </div>
              <div className={`li-acc${about ? " open" : ""}`} id="about">
                <button className="li sl" type="button" aria-expanded={about} aria-controls="about-body" onClick={() => setAbout(!about)}>
                  <span className="lic shp-flower c-ink">
                    <Ic id="i-info" />
                  </span>
                  <span className="lt">
                    <b>About Caracal</b>
                    <span>Version 0.1, test version</span>
                  </span>
                  <Ic id="i-chev" cls="i-sm chev chev-down" />
                </button>
                <div className="acc-body" id="about-body" inert={!about}>
                  <div className="acc-in about-in">
                    <p>
                      <b>Caracal never holds your money or your keys.</b> Your wallet is a smart wallet on Stellar that only your passkey controls. Caracal shows what your money is for, and covers network fees so you never need to buy crypto for them.
                    </p>
                    <p>
                      <b>This is a test version</b> on Stellar testnet with test money, so nothing here is real naira or real dollars.
                    </p>
                  </div>
                </div>
              </div>
              {(who.kind === "ready" || who.kind === "no-wallet" || who.kind === "problem") && (
                <>
                  <button className="li li-out sl" type="button" aria-expanded={asking} aria-controls="so-box" onClick={() => setAsking(!asking)}>
                    <span className="lic">
                      <Ic id="i-logout" />
                    </span>
                    <span className="lt">
                      <b>Sign out</b>
                    </span>
                  </button>
                  <div className="so-box" id="so-box" hidden={!asking}>
                    <p>
                      <b>Sign out of Caracal on this device?</b> Your money stays in your wallet. To get back in, sign in with Google and use your passkey.
                    </p>
                    {out.kind === "failed" && <p className="msg msg-bad">{SIGN_OUT_FAILED}</p>}
                    <div className="nv-btns two">
                      <button className="btn btn-outline btn-sm sl" type="button" onClick={() => setAsking(false)} disabled={out.kind === "going"}>
                        Stay signed in
                      </button>
                      <button className="btn btn-ink btn-sm sl" type="button" onClick={signOut} disabled={out.kind === "going"}>
                        {out.kind === "going" ? "Signing out..." : "Sign out"}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      {snack}
    </main>
  );
}
