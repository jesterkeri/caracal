"use client";

import "@/styles/design/profile.css";
import "@/styles/design/invoices.css";
import "@/styles/design/money.css";
import "@/styles/design/tax.css";
import "@/styles/design/bridge-tax.css";
import { CalcPaws, ProfileCat } from "@/components/design/profile-parts";
import { useEffect, useState } from "react";
import { followAccount, readSignInState } from "@/lib/auth/account";
import { browserStore, rememberedWallet } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import type { Classification, PaymentRow, TaxOutcome } from "@/lib/tax/pipeline";
import { ResultView, group } from "./result-view";
import { scaled } from "@/lib/money/math";
import { forgetTaxSeen, writeTaxSeen } from "@/lib/money/plans";
import { lagosToday } from "@/lib/money/derive";
import { TAX_YEAR } from "@/lib/tax/year";
import { peekTaxAnswers, readTaxAnswers, writeTaxAnswers, type TaxAnswers } from "@/lib/tax/answers";
import { AnswersFold } from "./answers-fold";

type Who = { kind: "checking" } | { kind: "error"; message: string } | { kind: "no-wallet" } | { kind: "ready"; wallet: string };
type Run = { kind: "idle" } | { kind: "running" } | { kind: "failed"; message: string } | { kind: "done"; outcome: TaxOutcome };

const FAILED = "Caracal could not get an estimate. No number was produced. Check your connection and try again.";

/** Removes the estimate kept for Money. False when it is still there to be read (storage refused the removal). */
function forgetMoneyEstimate(wallet: string): boolean {
  return forgetTaxSeen(browserStore, wallet);
}

/** The estimate kept for Money could not be removed after the answers or a payment's answer changed (Codex release R4 #2). */
const MONEY_KEPT =
  "This browser would not remove the tax estimate it keeps for the Money page, so Safe to spend may still use your earlier answers. Clear this site's data in your browser settings, then estimate again.";

/** The same answers as kept: the elsewhere text counts only under scope "elsewhere", as it is stored. */
function sameAnswers(kept: TaxAnswers, a: TaxAnswers): boolean {
  return kept.scope === a.scope && kept.rent === a.rent && kept.elsewhere === (a.scope === "elsewhere" ? a.elsewhere : "");
}

/** Another tab kept different answers while this estimate was worked out (adversary zk1). */
const CHANGED_ELSEWHERE = "Your tax answers were changed in another tab while this estimate was worked out, so it is not shown. Reload the page to estimate from the newer answers.";

/** The answers kept for this wallet could not be read back when the estimate arrived (Codex release R5 #1). */
const UNREADABLE =
  "This browser would not read back your saved tax answers, so this estimate is not shown: it could not be checked against what Caracal shows you next time. Reload the page and try again.";

/** Storage would neither update nor remove the answers kept for this wallet (Codex release R3 #1). */
const NOT_KEPT =
  "This browser would not save your new answers and still holds your earlier ones, so no estimate was made: it could not match what Caracal shows you next time. Clear this site's data in your browser settings, then try again.";

/** Longest wait for the estimate. Reading a year of payments and the CBN rates normally takes seconds. */
const ESTIMATE_TIMEOUT_MS = 120_000;
const TOO_SLOW = "Caracal did not get an estimate within 2 minutes, so it stopped waiting. No number was produced. Try again.";

/** Bumped by every edit and every Estimate: an answer for answers that have since changed is dropped. */
let asked = 0;
/** The estimate request still on its way, if any: aborted once its answer can no longer be shown (adversary t17). */
let inFlight: AbortController | null = null;

export default function TaxPage() {
  const [who, setWho] = useState<Who>({ kind: "checking" });
  const [scope, setScope] = useState<"all" | "elsewhere" | null>(null);
  const [elsewhere, setElsewhere] = useState("");
  const [rent, setRent] = useState("");
  const [run, setRun] = useState<Run>({ kind: "idle" });
  // The in-year payments the server listed, and the person's answer for each (nothing is preselected).
  const [listed, setListed] = useState<PaymentRow[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, Classification>>({});

  useEffect(() => {
    let gone = false;
    let unfollow = () => {};
    (async () => {
      if (!supabaseEnvOrNull()) return window.location.replace("/signin");
      const auth = supabaseBrowser().auth;
      const now = await readSignInState(auth);
      if (now.kind === "signed-out") return window.location.replace("/signin");
      if (now.kind === "unverified") throw new Error("the sign-in could not be verified");
      if (gone) return;
      // Another tab signing out, or signing in as someone else, ends this page's account: nothing of this
      // account stays on screen (no wallet, no estimate, no answer still on its way) and the page loads again.
      unfollow = followAccount(auth, now.id, () => {
        asked++;
        inFlight?.abort();
        setRun({ kind: "idle" });
        setListed(null);
        setAnswers({});
        setWho({ kind: "checking" });
        window.location.reload();
      });
      const wallet = rememberedWallet(browserStore, now.id);
      // This year's answers, if this browser kept them for this wallet, are filled in again and the estimate runs from them
      // at once, so the page does not ask again on every visit (Joshua, 1 Dec). Changing an answer clears the result as before.
      const kept = wallet ? readTaxAnswers(browserStore, wallet, TAX_YEAR) : null;
      if (kept) {
        setScope(kept.scope);
        setElsewhere(kept.elsewhere);
        setRent(kept.rent);
      }
      setWho(wallet ? { kind: "ready", wallet } : { kind: "no-wallet" });
      if (wallet && kept) void estimate({ wallet, a: kept });
    })().catch((e: unknown) => {
      console.error("could not check the sign-in:", e instanceof Error ? e.message : String(e));
      if (!gone) setWho({ kind: "error", message: "Caracal could not verify your sign-in. Check your connection and reload the page." });
    });
    return () => {
      gone = true;
      unfollow();
    };
  }, []);

  /** A changed answer makes any result (or one still being worked out) stale: it is cleared, not left beside the new answers. */
  /** A payment counted differently changes the tax at once: the estimate kept for Money stops counting first (Codex release
   *  R4 #2). If it cannot be removed, the new answer is not applied, so Tax and Money still agree (Codex release R5 #2). */
  function reclassify(id: string, value: "income" | "not_income") {
    edited();
    if (who.kind === "ready" && !forgetMoneyEstimate(who.wallet)) return setRun({ kind: "failed", message: MONEY_KEPT });
    setAnswers((a) => ({ ...a, [id]: value }));
  }

  function edited() {
    asked++;
    // The request for the old answers is cancelled, so the server stops working on it too.
    inFlight?.abort();
    setRun({ kind: "idle" });
  }

  /** Runs the estimate from the answers on screen, or, on opening, from the answers this browser kept (`given`): the state
   *  set from them is not readable until the next render. */
  async function estimate(given?: { wallet: string; a: TaxAnswers }) {
    const wallet = given?.wallet ?? (who.kind === "ready" ? who.wallet : null);
    const a = given?.a ?? (scope === null ? null : { scope, elsewhere, rent });
    if (wallet === null || a === null) return;
    // Fail closed when older answers stay in this browser: an estimate now would differ from the one the next visit
    // makes from them (Codex release R3 #1).
    // Answers different from the ones kept make Money's kept estimate stale at once, whatever this request ends in: Safe to
    // spend never stands on tax worked out from answers the person has since changed (adversary zl1). Unchanged answers
    // keep it, so a service that could not answer changes nothing.
    // A record that cannot be read may be older answers, so it counts as different (adversary zp1); so does no record,
    // since Money's estimate may then stand on answers that were never kept (adversary zq1).
    const before = peekTaxAnswers(browserStore, wallet, TAX_YEAR);
    const changed = before === "unreadable" || before === null || !sameAnswers(before, a);
    if (changed && !forgetMoneyEstimate(wallet)) return setRun({ kind: "failed", message: MONEY_KEPT });
    if (!writeTaxAnswers(browserStore, wallet, TAX_YEAR, a)) {
      asked++;
      inFlight?.abort();
      return setRun({ kind: "failed", message: NOT_KEPT });
    }
    const mine = ++asked;
    const current = () => mine === asked;
    setRun({ kind: "running" });
    inFlight?.abort();
    const stop = new AbortController();
    inFlight = stop;
    let tooSlow = false;
    const timer = setTimeout(() => {
      tooSlow = true;
      stop.abort();
    }, ESTIMATE_TIMEOUT_MS);
    try {
      const res = await fetch("/tax/estimate", {
        method: "POST",
        signal: stop.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet,
          annualRentNgn: a.rent,
          otherIncome: a.scope === "all" ? { kind: "all-in-caracal" } : { kind: "elsewhere", amountNgn: a.elsewhere },
          // Only answers for payments on the list on screen are sent.
          classifications: Object.fromEntries(Object.entries(answers).filter(([id]) => listed?.some((p) => p.id === id))),
        }),
      });
      const body = (await res.json()) as TaxOutcome | { error: string };
      if (!current()) return;
      if ("error" in body) return setRun({ kind: "failed", message: body.error });
      if (!res.ok || typeof body.status !== "string") return setRun({ kind: "failed", message: FAILED });
      // A list given for information only asks for no answers (adversary t21): the result shows it instead.
      if (body.status === "refused" && body.listOnly) setListed(null);
      if (body.status === "refused" && body.payments !== undefined && !body.listOnly) {
        // The server's list replaces ours: an answer for a payment no longer on it is dropped.
        const ids = new Set(body.payments.map((p) => p.id));
        setListed(body.payments);
        setAnswers((a) => Object.fromEntries(Object.entries(a).filter(([id]) => ids.has(id))));
      }
      // Kept for the Money page, which holds back tax still owed beyond the Tax pot. If this browser will not keep it,
      // Money says it has no estimate rather than showing a Safe to spend without the tax.
      // A refused estimate, or one this browser would not keep, also forgets the older one: Safe to spend never stands
      // on an estimate a later attempt did not confirm (Codex design R1 #1). A service that could not answer changes nothing.
      // It keeps the newest ledger it read (coverage.to) as the last instant it counted payments through (adversary d18).
      // Shown only while this browser still holds these answers (or none a visit would restore): another tab may have kept
      // newer ones meanwhile, and the next visit would estimate from those (adversary zk1).
      const held = peekTaxAnswers(browserStore, wallet, TAX_YEAR);
      if (held === "unreadable") return setRun({ kind: "failed", message: UNREADABLE });
      if (held !== null && !sameAnswers(held, a)) {
        return setRun({ kind: "failed", message: CHANGED_ELSEWHERE });
      }
      if (body.status === "ok") {
        const totalKobo = scaled(body.estimate.totalTaxNgn, 2);
        const kept = totalKobo !== null && writeTaxSeen(browserStore, wallet, { totalKobo, asOf: body.context.asOf, through: body.context.coverage.to, taxYear: body.context.taxYear });
        // Neither kept nor removed: Money would go on using the older estimate, so this one is not shown either (adversary zn1).
        if (!kept && !forgetMoneyEstimate(wallet)) return setRun({ kind: "failed", message: MONEY_KEPT });
      } else if (body.status === "refused" && !forgetMoneyEstimate(wallet)) return setRun({ kind: "failed", message: MONEY_KEPT });
      setRun({ kind: "done", outcome: body });
    } catch {
      if (current()) setRun({ kind: "failed", message: tooSlow ? TOO_SLOW : FAILED });
    } finally {
      clearTimeout(timer);
      if (inFlight === stop) inFlight = null;
    }
  }

  const okShown = run.kind === "done" && run.outcome.status === "ok";
  return (
    <main className="main" id="main" tabIndex={-1}>
      <div className="page-head">
        <div>
          <h1 id="title">Tax</h1>
        </div>
      </div>

      <div className="mo tx">
        {/* An estimate takes the design's place at the top (its hero, receipt and cards); the answers it came from stay below. */}
        {okShown && <ResultView outcome={run.outcome} />}
        <div className="mo-panel">
          <div className="mo-col">
            {/* The design's brown hero with the caracal at its calculator; its words are the page's own heading and lead. */}
            {!okShown && (
            <section className="iv-hero-wrap" aria-label="Summary">
              <ProfileCat kind="calc" />
              <div className="iv-hero mo-hero tax">
                <h2 className="iv-k">Your naira tax estimate</h2>
                <p className="iv-sub">
                  Caracal reads the payments into your split contract, values each in naira at the Central Bank of Nigeria official rate for the day it arrived, and estimates your 2026
                  personal income tax. It refuses when it cannot prove it has all your payments for the year. Estimate, not tax advice.
                </p>
                {who.kind === "ready" && (
                  <p className="iv-row">
                    <span className="iv-stat">
                      Wallet: <span className="addr tx-addr">{who.wallet}</span>
                    </span>
                  </p>
                )}
              </div>
              <CalcPaws />
            </section>
            )}

            {who.kind === "checking" && <p className="small muted">Checking your sign-in...</p>}
            {who.kind === "error" && <p className="msg msg-bad">{who.message}</p>}
            {who.kind === "no-wallet" && (
              <p className="msg msg-info">
                Caracal does not know your wallet on this browser yet. Open <a className="link" href="/wallet">your wallet page</a>, connect your wallet, then come back.
              </p>
            )}

            {who.kind === "ready" && (
              <AnswersFold folded={okShown || run.kind === "running"} running={run.kind === "running"} scope={scope} elsewhere={elsewhere} rent={rent}>
              <div className="mo-sec tx-form">
                <fieldset className="tx-q">
                  <legend className="mo-sec-h">
                    <h2>Does all your income for the year arrive in this wallet?</h2>
                  </legend>
                  <div className="tx-choices">
                    <label className="choice">
                      <input type="radio" name="scope" checked={scope === "all"} onChange={() => (setScope("all"), edited())} />
                      Yes, all of it arrives through my Caracal split contract.
                    </label>
                    <label className="choice">
                      <input type="radio" name="scope" checked={scope === "elsewhere"} onChange={() => (setScope("elsewhere"), edited())} />
                      No, some income arrives somewhere else.
                    </label>
                  </div>
                </fieldset>
                <div className="tx-fields">
                  {scope === "elsewhere" && (
                    <label className="field">
                      Income that arrives elsewhere this year, in naira (it is added as you say it, and not checked on chain)
                      <input className="input" inputMode="decimal" value={elsewhere} onChange={(e) => (setElsewhere(e.target.value), edited())} placeholder="2500000" />
                    </label>
                  )}
                  <label className="field">
                    Rent you pay for the year, in naira (optional, for the rent relief)
                    <input className="input" inputMode="decimal" value={rent} onChange={(e) => (setRent(e.target.value), edited())} placeholder="600000" />
                  </label>
                </div>
                <button className="btn btn-green tx-go" disabled={scope === null || run.kind === "running"} onClick={() => void estimate()}>
                  {run.kind === "running" ? "Working it out..." : "Estimate my 2026 tax"}
                </button>
                {scope === null && <p className="mo-note">Answer the income question first: Caracal cannot see income that arrives elsewhere unless you say so.</p>}
              </div>
              </AnswersFold>
            )}
          </div>

          <div className="mo-col">
            {who.kind === "ready" && listed !== null && (
              <fieldset className="mo-sec tx-q tx-pays">
                <legend className="mo-sec-h">
                  <h2>Was each payment income?</h2>
                </legend>
                <p className="mo-note">
                  A payment on chain shows an amount and who sent it, not what it was for. Say whether each one is income for you. A transfer from another wallet of yours, or a
                  refund, is not income. Caracal makes no estimate until every payment has an answer, and payments you mark as not income are left out by your own answer and are not checked on chain.
                </p>
                {listed.length === 0 && <p className="mo-note">There are no payments in 2026 to answer for.</p>}
                {listed.map((p) => (
                  <div key={p.id} className="tx-pay">
                    <p className="num tx-pay-h">
                      {p.date}: <strong>{group(p.amount)} {p.asset}</strong>
                    </p>
                    <p className="tx-pay-f">
                      From <span className="addr">{p.from}</span>. Invoice reference: {p.invoiceRef || "none"}.
                    </p>
                    <div className="tx-choices tx-two">
                      <label className="choice">
                        <input type="radio" name={`pay-${p.id}`} checked={answers[p.id] === "income"} onChange={() => reclassify(p.id, "income")} />
                        Income
                      </label>
                      <label className="choice">
                        <input type="radio" name={`pay-${p.id}`} checked={answers[p.id] === "not_income"} onChange={() => reclassify(p.id, "not_income")} />
                        Not income
                      </label>
                    </div>
                  </div>
                ))}
              </fieldset>
            )}

            {run.kind === "failed" && <p className="msg msg-bad">{run.message}</p>}
            {run.kind === "done" && !okShown && <ResultView outcome={run.outcome} />}
          </div>
        </div>
      </div>
    </main>
  );
}
