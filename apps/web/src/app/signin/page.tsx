"use client";

import { useEffect, useState } from "react";
import CaracalMark from "@/components/caracal-mark";
import { followAccount, followSignInOrOut, readSignInState, type SignInState } from "@/lib/auth/account";
import { SIGNIN_ERRORS, authErrorLabel, signinErrorMessage, upstreamErrorCode, upstreamLogLabel, type SigninErrorCode } from "@/lib/auth/signin-errors";
import { SIGN_OUT_FAILED, WALLET_OWNER_KEY, browserStore, endSupabaseSession, signOutEverywhere } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { getKit } from "@/lib/stellar/kit";

// True while this tab signs out, so its own sign-out event does not reload the
// page before the wallet disconnect has finished.
let signingOutHere = false;
// Counts sign-outs that succeeded here. A sign-in check that began before one
// is out of date when it ends, and does not overwrite the signed-out state.
// A sign-out that failed leaves the session as it was, so the check's result
// still applies.
let signOutsHere = 0;
/** True when this browser keeps a wallet bound to this account (a read: it changes nothing). */
function hasWalletHere(userId: string): boolean {
  try {
    return browserStore.getItem(WALLET_OWNER_KEY) === userId;
  } catch {
    return false;
  }
}
/** True when the passkey kit in this browser still holds a saved wallet: after Disconnect on /wallet the owner key stays,
 *  but the kit's saved wallet is gone and Home would only say "Connect your wallet" (adversary u4). The kit's silent
 *  restore is the check Home itself uses (restoreWallet); a kit that cannot load or answer in 10 s counts as none. */
async function kitHoldsWallet(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), 10_000)));
    const found = await Promise.race([getKit().then((k) => k.connectWallet()), late]);
    return found !== null && found !== undefined;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
/** Supabase's error from the address fragment, kept briefly for an effect run again at once (see the effect). */
let fragmentCause: { code: SigninErrorCode; search: string; at: number } | null = null;
/**
 * The address this page keeps: its path, and the query's `error` only as one of the fixed codes (any other value becomes
 * "failed", the message signinErrorMessage shows for it). Every other query key and value, and the fragment, are
 * dropped, since any of them may carry a token (Codex sign-in R6). /signin never exchanges a sign-in code: the callback
 * does, and the site root forwards a code there, so a `code` here is dropped too. This runs before the Supabase client is
 * made; only when history.replaceState is refused is the client made while the page is already loading again at the
 * kept address (adversary s11).
 */
function keptSignInAddress(): string {
  const error = new URLSearchParams(window.location.search).get("error");
  const kept = !error ? null : Object.hasOwn(SIGNIN_ERRORS, error) ? error : "failed";
  return window.location.pathname + (kept ? `?error=${kept}` : "");
}

/**
 * Reads the error fields of the address fragment, logs the error's name if it is a known one, and replaces the address
 * with keptSignInAddress() (no fragment, only a fixed error code in the query). Returns undefined when there is no
 * fragment, else the cause it names (null for none). If the browser refuses history.replaceState (a sandboxed frame, a
 * rate limit), the page is loaded again at that address, so a token is never left in the address, whichever field of
 * the query or fragment carries it (adversary s3, Codex sign-in R1, R2 and R6).
 */
function takeFragmentCause(): SigninErrorCode | null | undefined {
  const rawHash = window.location.hash ?? "";
  let cause: SigninErrorCode | null | undefined = undefined;
  if (rawHash.length > 1) {
    const hash = new URLSearchParams(rawHash.slice(1));
    cause = upstreamErrorCode(hash);
    if (cause) console.error("sign-in error from Supabase (in the address fragment):", upstreamLogLabel(hash.get("error_code") ?? hash.get("error")));
  }
  const kept = keptSignInAddress();
  if (rawHash.length === 0 && window.location.pathname + window.location.search === kept) return cause;
  try {
    history.replaceState(null, "", kept);
  } catch (e) {
    // Any field's value may carry a token (a crafted #error_description=... or ?state=..., say), so the page is loaded
    // again at the kept address whatever the fields are (Codex sign-in R2, R6).
    console.error("could not clear the address:", e instanceof Error ? e.name : "unknown");
    try {
      window.location.replace(kept);
    } catch (e2) {
      console.error("could not clear the address by loading the page again either, so it may still hold it:", e2 instanceof Error ? e2.name : "unknown");
    }
  }
  return cause;
}

export default function SignIn() {
  const configured = supabaseEnvOrNull() !== null;
  const [error, setError] = useState<string | null>(configured ? null : SIGNIN_ERRORS.config);
  const [signIn, setSignIn] = useState<SignInState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Supabase can put a session's tokens, or its error, after "#" in this address. Whatever the query says and whether
    // or not sign-in is set up here, the fragment is read for its error fields only and then cleared (Codex sign-in R1).
    const fromFragment = takeFragmentCause();
    if (!configured) return;
    // Only fixed messages are shown; the URL carries a code, never wording.
    let code = new URLSearchParams(window.location.search).get("error");
    // When Supabase cannot match a sign-in to this browser (a retried or reused tab), it puts its error after "#",
    // which the server never sees: the callback can then only say "not started", and the site root sends no code at all.
    // The fragment's error code then names the real cause. What it said is kept for a few seconds, so an effect run again
    // at once (React StrictMode in development) still shows it after the address was cleared (adversary s1).
    if (code === null || code === "not_started") {
      if (fromFragment !== undefined) fragmentCause = fromFragment ? { code: fromFragment, search: window.location.search, at: Date.now() } : null;
      if (fragmentCause && fragmentCause.search === window.location.search && Date.now() - fragmentCause.at < 5_000) code = fragmentCause.code;
    }
    const auth = supabaseBrowser().auth;
    let unfollow: (() => void) | undefined;
    let gone = false;
    const signOutsAtStart = signOutsHere;
    // Only a session Supabase confirmed is shown as signed in. One that is
    // stored here but could not be confirmed keeps its Sign out control.
    readSignInState(auth)
      .then(async (now) => {
        if (gone) return;
        // Someone signed in whose wallet is saved in this browser for this account has nothing to do here: Home is next.
        // Nothing is disconnected or forgotten; the kit's saved wallet must still be there (adversary u4).
        if (now.kind === "verified" && hasWalletHere(now.id) && (await kitHoldsWallet())) {
          // A sign-out pressed here while the kit was checking wins: a signed-out person is not sent to Home (adversary t26).
          if (gone || signOutsHere !== signOutsAtStart) return;
          window.location.replace("/home");
          return;
        }
        if (gone) return;
        // An error already shown (a sign-out that failed meanwhile) is kept. A failed sign-in from the address is told
        // only to someone signed out, who sees Continue with Google: a person signed in already (an old attempt came
        // back) is not told to press a button the page does not show (adversary s1).
        if (now.kind === "signed-out") setError((shown) => shown ?? signinErrorMessage(code));
        if (signOutsHere !== signOutsAtStart) return;
        setSignIn(now);
        // A sign-in or sign-out in another tab: show the page for the new state.
        // A page that could not verify has no account to compare, so it reloads on a sign-in or sign-out another tab
        // reports, which shows the page for the new state (adversary s3).
        unfollow =
          now.kind === "unverified"
            ? followSignInOrOut(auth, () => window.location.reload(), () => signingOutHere)
            : followAccount(auth, now.kind === "verified" ? now.id : null, () => window.location.reload(), () => signingOutHere);
      });
    return () => {
      gone = true;
      unfollow?.();
    };
  }, [configured]);

  async function google() {
    setBusy(true);
    setError(null);
    let failure: string | null = null;
    try {
      const { error } = await supabaseBrowser().auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      });
      if (error) failure = authErrorLabel(error);
    } catch (e) {
      // A throw (storage blocked for the sign-in verifier, say) must not leave
      // the button on "Opening Google..." with nothing shown.
      failure = authErrorLabel(e);
    }
    if (failure !== null) {
      console.error("sign-in could not start:", failure);
      setError(SIGNIN_ERRORS.failed);
      setBusy(false);
    }
  }

  async function signOut() {
    // Also disconnects the passkey wallet, so the next person to sign in on
    // this browser never sees this account's wallet.
    signingOutHere = true;
    try {
      await signOutEverywhere(browserStore, getKit(), () => endSupabaseSession(supabaseBrowser().auth));
      signOutsHere += 1;
      setSignIn({ kind: "signed-out" });
      setError(null); // an earlier "still signed in" is no longer true
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      setError(SIGN_OUT_FAILED);
    } finally {
      signingOutHere = false;
    }
  }

  return (
    <main className="signin" id="main" tabIndex={-1}>
      <section className="card-hero signin-hero">
        <div className="signin-brand">
          <CaracalMark className="signin-logo" />
          Caracal
          <span className="badge-testnet">Stellar testnet</span>
        </div>
        <div className="signin-pitch">
            <p className="signin-kicker">For freelancers paid in USDC</p>
            <p className="signin-title">Get paid in dollars. Have it sorted the moment it lands.</p>
            <ul className="signin-points">
            <li><span className="signin-tick"><svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>Send invoices your clients pay in USDC</li>
            <li><span className="signin-tick"><svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>Every payment splits into Tax, Goal and Spend</li>
            <li><span className="signin-tick"><svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>Only your passkey can move your money</li>
          </ul>
        </div>
      </section>
      <section className="signin-panel">
        <div className="signin-host">
            {/* the caracal peeks over the card: head behind it, paws in front on its edge (as in the design) */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="signin-cat-head" src="/caracal-head.svg" alt="" width={112} height={94} />
            <div className="card signin-card">
              <div className="flex flex-col gap-2">
                <h1 className="h1">Sign in to Caracal</h1>
                <p className="lead">
                  Google identifies your account in the app. It cannot sign transactions or move money: only your passkey can.
                </p>
              </div>
      {signIn?.kind === "verified" ? (
        <div className="flex flex-col gap-3">
          <div className="card-sunken">
          <p>
            Signed in as <strong>{signIn.email ?? "your Google account"}</strong>.
          </p>
          </div>
          <a className="btn btn-primary btn-block" href="/wallet">
            Go to your wallet
          </a>
          <button className="link small self-center" onClick={signOut}>
            Sign out
          </button>
        </div>
      ) : signIn?.kind === "unverified" ? (
        // Not shown as signed in, and no way into the wallet: the session could
        // not be confirmed. Signing out works without reaching Supabase.
        <div className="flex flex-col gap-3">
          <div className="msg msg-unsure">
          <p>Caracal could not verify your sign-in. Check your connection and reload the page, or sign out and sign in again.</p>
          </div>
          <button className="link small self-start" onClick={signOut}>
            Sign out of this browser
          </button>
        </div>
      ) : configured && signIn === null ? (
        // Checking can take up to the 10 s request deadline. A session may be
        // stored here, so Sign out is offered meanwhile, and Google is not:
        // starting a second sign-in over an unknown one helps no one.
        <div className="flex flex-col gap-3">
          <p className="msg msg-info">Checking your sign-in...</p>
          <button className="link small self-start" onClick={signOut}>
            Sign out of this browser
          </button>
        </div>
      ) : (
        <button
          className="btn btn-primary btn-block btn-google"
          onClick={google}
          disabled={busy || !configured}
        >
          <span className="g-badge"><svg className="h-5 w-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.5z"/></svg></span>
          {busy ? "Opening Google..." : "Continue with Google"}
        </button>
      )}
      {error && (
        <p role="alert" className="msg msg-bad">
          {error}
        </p>
      )}
              <p className="signin-fine">Caracal never holds your money or your keys.</p>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="signin-cat-paws" src="/caracal-paws.svg" alt="" width={112} height={19} />
        </div>
      </section>
    </main>
  );
}
