"use client";

// Money (design/site/money.html): Earnings, Savings and Spending for the signed-in account's wallet. Every figure is
// read live: the pots and split from the split contract, the payments it recorded (valued at CBN rates) from
// /money/earnings, and the person's own plans from this browser. A tab shows only once both reads are in; a read that
// fails says so, with Try again, and nothing on the page is guessed.

import { useEffect, useMemo, useState } from "react";
import "@/styles/design/profile.css";
import "@/styles/design/invoices.css";
import "@/styles/design/money.css";
import "@/styles/design/bridge-money.css";
import { Loader, useToast } from "@/components/ui";
import {
  goalThisMonth,
  lagosDayOf,
  lagosToday,
  monthKey,
  payersOf,
  paysOf,
  readsWholeFrom,
  type Payer,
} from "@/lib/money/derive";
import { shortDay } from "@/lib/money/format";
import { useLagosToday } from "@/lib/money/use-today";
import { safeToSpend } from "@/lib/money/math";
import {
  EMPTY_PLANS,
  PLANS_CHANGED,
  readPlans,
  taxBasis,
  taxWaitText,
  writePlans,
  type TaxBasis,
} from "@/lib/money/plans";
import { useMoney } from "@/lib/money/use-money";
import { browserStore } from "@/lib/auth/wallet-binding";
import { EarningsTab } from "./earnings-tab";
import { SavingsTab, SplitEditor, forgetSplitDraft } from "./savings-tab";
import { SpendingTab } from "./spending-tab";
import { MoneySheets, type Open } from "./sheets";
import { Msg, SkList } from "./parts";
import { MoneyCat, MoneyPaws } from "@/components/design/money-parts";

type Sec = "earnings" | "savings" | "spending";
const SECS: [Sec, string][] = [
  ["earnings", "Earnings"],
  ["savings", "Savings"],
  ["spending", "Spending"],
];
// "#split" is Savings with the split slider open (lib/split/prefill.ts MONEY_SPLIT_HREF, the split page's Change your split).
const secOf = (h: string): Sec =>
  h === "savings" || h === "split"
    ? "savings"
    : h === "spending"
      ? h
      : "earnings";

/**
 * Money reads its address's #section when it loads. A link to /money#split followed while Money is open (the + menu's Edit
 * split) only changes the hash, so the page is loaded again there, as it is from any other page, and the slider opens
 * (adversary u1). Only #split: Money's own tabs change the hash without this event (replaceState).
 */
function ReloadOnSplitHash() {
  useEffect(() => {
    const f = () => {
      if (window.location.hash === "#split") window.location.reload();
    };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return null;
}

export default function MoneyPage() {
  const { who, split, earnings, plans, taxSeen, savePlans, retry } = useMoney();
  const [sec, setSec] = useState<Sec>(() =>
    typeof window === "undefined"
      ? "earnings"
      : secOf(window.location.hash.slice(1)),
  );
  const [open, setOpen] = useState<Open>(null);
  const [snack, toast] = useToast();
  const today = useLagosToday() ?? "";

  const go = (s: Sec, focus = false) => {
    if (s !== "savings") forgetSplitDraft();
    setSec(s);
    try {
      history.replaceState(null, "", `#${s}`);
    } catch {
      /* the address bar keeps its old hash */
    }
    if (focus) document.getElementById(`tab-${s}`)?.focus();
  };

  const loaded = split.kind === "read" ? split.loaded : null;
  const outcome = earnings.kind === "read" ? earnings.outcome : null;
  const pays = useMemo(
    () => (outcome?.status === "ok" ? paysOf(outcome.payments) : []),
    [outcome],
  );
  const p = plans.ok ? plans.plans : EMPTY_PLANS;
  const payers = useMemo(
    () => payersOf(pays, p.sources, today),
    [pays, p.sources, today],
  );
  const rate = outcome?.status === "ok" ? outcome.today : null;
  const rateUnclear =
    outcome?.status === "ok" ? outcome.todayUnclear : undefined;
  const pots = loaded?.kind === "present" ? loaded.pots : null;
  const config = loaded?.kind === "present" ? loaded.config : null;
  // The split slider needs only the chain's read of the split: while the payments are still read, or when they could
  // not be, Savings still offers it, so the split page's Change your split always leads to a slider (adversary v2).
  // After a failed read, the split this wallet last read keeps the slider (only the slider) on screen (use-money `kept`).
  const sliderSplit = config ?? (split.kind === "read" ? (split.kept ?? null) : null);
  const splitAlone =
    sec === "savings" && sliderSplit ? (
      <div className="mo-col">
        <SplitEditor taxBps={sliderSplit.taxBps} goalBps={sliderSplit.goalBps} whileLoading />
      </div>
    ) : null;
  const goalMonth = goalThisMonth(pays, today);
  // Safe to spend stands only on a current tax estimate (Codex design R1 #1): none, or one older than a payment, is not zero tax.
  const basis: TaxBasis =
    outcome?.status === "ok"
      ? taxBasis(taxSeen, {
          payments: outcome.payments,
          coverageFrom: outcome.coverage.from,
          complete: outcome.complete,
          unclassified: outcome.unclassified,
        })
      : { kind: "none" };
  const taxWait =
    basis.kind === "current"
      ? null
      : taxWaitText(basis, (iso) => shortDay(lagosToday(new Date(iso))));
  const safeOf = (spendUnits: bigint, goalPotUnits: bigint) =>
    pots && rate && basis.kind === "current"
      ? safeToSpend({
          spendUnits,
          goalPotUnits,
          taxPotUnits: pots.tax,
          goalThisMonthUnits: goalMonth,
          goals: p.goals,
          bills: p.bills,
          subs: p.subs,
          taxEstimateKobo: basis.seen.totalKobo,
          rate: rate.rate,
          today,
        })
      : null;
  const safe = pots ? safeOf(pots.spend, pots.goal) : null;

  const onWatch = (act: "okd" | "end", py: Payer) => {
    if (!plans.ok)
      return toast("Your saved plans could not be read, so nothing changed.");
    const cur = p.sources[py.from] ?? { kind: py.kind };
    const next =
      act === "okd"
        ? { ...cur, okd: monthKey(today) }
        : { ...cur, ended: true };
    const r = savePlans({ ...p, sources: { ...p.sources, [py.from]: next } });
    if (r !== true)
      return toast(
        r === "changed"
          ? PLANS_CHANGED
          : "This browser did not keep it, so nothing changed.",
      );
    toast(
      act === "okd"
        ? "Got it. Caracal will check again next month."
        : "Marked as ended. It no longer counts as regular income.",
    );
  };

  // A failed payments read has no outcome, so `ready` waits only for both reads to end; the failure is shown below.
  const ready =
    who.kind === "ready" &&
    loaded !== null &&
    earnings.kind !== "loading" &&
    today !== "";
  let body: React.ReactNode;
  if (who.kind === "checking") body = <SkList n={4} />;
  else if (who.kind === "problem")
    body = <p className="msg msg-bad">{who.message}</p>;
  else if (who.kind === "no-wallet")
    body = (
      <p className="msg msg-info">
        Caracal does not know your wallet on this browser yet. Open{" "}
        <a className="link" href="/wallet">
          your wallet page
        </a>
        , connect your wallet, then come back.
      </p>
    );
  else if (!plans.ok)
    body = (
      <>
        <Msg
          icon="i-alert"
          h="Your plans could not be read"
          p={
            plans.reason === "blocked"
              ? "This browser is blocking storage, so your goals, bills and subscriptions cannot be read. Allow site data for Caracal and reload."
              : "The goals, bills and subscriptions saved in this browser are damaged, so Caracal will not guess at them. You can clear them and start again; nothing on chain changes."
          }
          act={
            plans.reason === "unreadable" ? (
              <button
                className="btn btn-green btn-sm"
                type="button"
                onClick={() => {
                  if (
                    who.kind !== "ready" ||
                    !window.confirm(
                      "Clear the goals, bills and subscriptions saved in this browser? This cannot be undone.",
                    )
                  )
                    return;
                  // Read again at the press: another tab may have saved good plans since this one read the damaged record,
                  // and those are never cleared from here; the page loads again to show them (adversary d26).
                  if (readPlans(browserStore, who.wallet).ok)
                    return window.location.reload();
                  if (!writePlans(browserStore, who.wallet, EMPTY_PLANS))
                    return toast(
                      "This browser did not keep it, so nothing changed.",
                    );
                  window.location.reload();
                }}
              >
                Clear them and start again
              </button>
            ) : undefined
          }
        />
        {/* The slider reads only the chain and saves nothing here (it opens /split), so it cannot touch the damaged plans (d9); asked for by Savings or #split only (adversary v3). */}
        {splitAlone}
      </>
    );
  else if (!ready)
    body =
      split.kind === "loading" || earnings.kind === "loading" ? (
        <>
          <div className="flex flex-col items-center gap-3 py-10" role="status">
            <Loader />
            <span className="small muted">
              Reading your pots and payments from Stellar testnet
            </span>
          </div>
          {splitAlone}
        </>
      ) : null;
  // Plans that cannot be read keep their own message (and its Clear button) on screen: nothing below may replace it
  // or draw a tab from empty plans that a press could then save over the damaged record (adversary d9).
  if (ready && loaded && plans.ok) {
    // The browser read a split but the server found none (an RPC behind, just after deploying): the reads disagree, so
    // that is a failed read with Try again, never "no split" (adversary d5).
    const failed =
      loaded.kind === "error"
        ? loaded.message
        : earnings.kind === "failed"
          ? earnings.message
          : outcome?.status === "unavailable"
            ? outcome.message
            : outcome?.status === "no-contract" && loaded.kind === "present"
              ? "Your split was read on Stellar testnet, but the payments service could not find it yet. Try again in a moment."
              : outcome?.status === "ok" && loaded.kind === "absent"
                ? "Caracal's payments service found your split, but this browser's read of the network did not yet. Try again in a moment."
                : null;
    if (failed)
      body = (
        <>
          <Msg
            icon="i-alert"
            h="This did not load"
            p={failed}
            act={
              <button
                className="btn btn-green btn-sm"
                type="button"
                onClick={retry}
              >
                Try again
              </button>
            }
          />
          {splitAlone}
        </>
      );
    else if (!outcome) body = null;
    else if (
      loaded.kind === "absent" ||
      (outcome.status === "no-contract" && loaded.kind !== "archived")
    )
      body = (
        <Msg
          icon="i-money"
          h="No split yet"
          p="Money shows what your split contract receives. Set up your split first, so each payment is shared between Tax, Goal and Spend."
          act={
            <a className="btn btn-green btn-sm" href="/split">
              Set up your split
            </a>
          }
        />
      );
    else if (loaded.kind === "archived")
      body = (
        <Msg
          icon="i-alert"
          h="Your split needs restoring"
          p="Your split contract's data expired on the network. Restore it on your split page; your money is still there."
          act={
            <a className="btn btn-green btn-sm" href="/split">
              Open your split
            </a>
          }
        />
      );
    else if (pots && config && outcome.status === "ok" && who.kind === "ready")
      body =
        sec === "earnings" ? (
          <EarningsTab
            today={today}
            rate={rate}
            pays={pays}
            payers={payers}
            plans={p}
            spendUnits={pots.spend}
            goalUnits={pots.goal}
            complete={outcome.complete}
            coverageFrom={outcome.coverage.from}
            onPayment={(pay) => setOpen({ kind: "pay", pay })}
            onSource={(payer) => setOpen({ kind: "source", payer })}
            onWatch={onWatch}
            okd={(from) => p.sources[from]?.okd}
          />
        ) : sec === "savings" ? (
          <SavingsTab
            today={today}
            rate={rate?.rate ?? null}
            plans={p}
            goalPotUnits={pots.goal}
            goalThisMonthUnits={goalMonth}
            monthReadFrom={
              !outcome.complete &&
              !readsWholeFrom(outcome.coverage.from, `${today.slice(0, 7)}-01`)
                ? lagosDayOf(outcome.coverage.from)
                : null
            }
            taxBps={config.taxBps}
            goalBps={config.goalBps}
            pays={pays}
            onGoal={(isNew) => setOpen({ kind: "goal", isNew })}
            onMove={() => setOpen({ kind: "move" })}
            onPickGoal={(i) => {
              const r = savePlans({ ...p, gi: i });
              if (r !== true)
                toast(
                  r === "changed"
                    ? PLANS_CHANGED
                    : "This browser did not keep it, so nothing changed.",
                );
            }}
          />
        ) : (
          <SpendingTab
            today={today}
            rate={rate}
            rateUnclear={rateUnclear}
            plans={p}
            spendUnits={pots.spend}
            safe={safe}
            taxSeen={taxSeen}
            taxWait={taxWait}
            taxOnHold={basis.kind === "unclassified"}
            onBill={(id) => setOpen({ kind: "bill", id })}
            onSub={(id) => setOpen({ kind: "sub", id })}
          />
        );
  }

  // No tabs over a message about plans that cannot be read: they would change nothing (a d8 suspicion).
  const showTabs = ready && plans.ok && body !== null && pots !== null;
  const at = SECS.findIndex(([s]) => s === sec);
  return (
    <main className="main" id="main" tabIndex={-1}>
      <ReloadOnSplitHash />
      <div className="page-head">
        <div>
          <h1 id="title">Money</h1>
        </div>
      </div>
      <div className="mo">
        <div className="mo-tabwrap a-in" id="tabwrap">
          <MoneyCat />
          {showTabs && (
            <div
              className="iv-filters mo-tabs"
              role="tablist"
              aria-label="Money"
              id="tabs"
              onKeyDown={(e) => {
                const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
                if (!d) return;
                e.preventDefault();
                go(SECS[(at + d + 3) % 3]![0], true);
              }}
            >
              <span
                className="fc-ind"
                aria-hidden="true"
                style={{
                  left: 3,
                  width: "calc((100% - 6px) / 3)",
                  transform: `translateX(${at * 100}%)`,
                }}
              />
              {SECS.map(([s, l]) => (
                <button
                  key={s}
                  type="button"
                  className="fchip sl"
                  role="tab"
                  id={`tab-${s}`}
                  aria-controls="panel"
                  aria-selected={s === sec}
                  tabIndex={s === sec ? 0 : -1}
                  onClick={() => go(s)}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
          <MoneyPaws />
        </div>
        <div
          id="panel"
          className="mo-panel a-in"
          role={showTabs ? "tabpanel" : undefined}
          aria-labelledby={showTabs ? `tab-${sec}` : undefined}
          tabIndex={-1}
        >
          {body}
        </div>
      </div>
      {who.kind === "ready" && (
        <MoneySheets
          open={open}
          onClose={() => setOpen(null)}
          plans={p}
          wallet={who.wallet}
          today={today}
          rate={rate}
          savePlans={savePlans}
          toast={toast}
          goalPotUnits={pots?.goal ?? BigInt(0)}
          goalThisMonthUnits={goalMonth}
          safeNow={safe?.safeKobo ?? null}
          safeAfterMove={(v) =>
            pots
              ? (safeOf(pots.spend + v, pots.goal - v)?.safeKobo ?? null)
              : null
          }
        />
      )}
      {snack}
    </main>
  );
}
