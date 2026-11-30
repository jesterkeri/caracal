"use client";

// Home (design/site/home.html): Safe to spend and how it adds up, the three pots, money in over the last six months,
// the latest payments and the wallet. All of it read live, as the Money page reads it (lib/money/use-money.ts).
// Cash out links to /cashout (merged from main). Left out until invoices are merged: New invoice and the Unpaid
// invoices tab (each needs a page this branch does not have). Left out until after submission (Joshua, 28 Nov): Money arrived.

import { useMemo, useState } from "react";
import "../money/money.css";
import { Icon } from "@/components/icons";
import { Amt, Loader, Sheet, useToast } from "@/components/ui";
import { koboText, monthName, noRateText, shortDay, unitsText } from "@/lib/money/format";
import { goalThisMonth, inYearSoFar, lagosDayOf, lagosToday, lastMonths, monthRead, payerInitials, paysOf, readsWholeFrom } from "@/lib/money/derive";
import { useGreeting, useLagosToday } from "@/lib/money/use-today";
import { safeToSpend, safeUnitsOf, shareOf } from "@/lib/money/math";
import { EMPTY_PLANS, taxBasis, taxWaitText, type TaxBasis } from "@/lib/money/plans";
import { useMoney } from "@/lib/money/use-money";
import { bpsText } from "@/lib/split/amounts";
import { explorerLink } from "@/lib/stellar/config";
import { Big, Msg, N, R, StackCard, kobo } from "../money/parts";

const ZERO = BigInt(0);

/** "same as", "up 12% on" or "down under 1% on" the month before, worded as the Earnings tab words it (adversary d22). */
function monthChangeText(now: bigint, prev: bigint): string {
  if (now === prev) return "same as";
  const pct = ((now > prev ? now - prev : prev - now) * BigInt(100)) / prev;
  return `${now > prev ? "up" : "down"} ${pct === ZERO ? "under 1" : pct.toString()}% on`;
}

export default function HomePage() {
  const { who, split, earnings, plans, taxSeen, retry } = useMoney();
  const [how, setHow] = useState(false);
  const [open, setOpen] = useState<string | null>("spend");
  const [snack, toast] = useToast();
  const today = useLagosToday() ?? "";
  const hello = useGreeting();
  const loaded = split.kind === "read" ? split.loaded : null;
  const outcome = earnings.kind === "read" ? earnings.outcome : null;
  const pays = useMemo(() => (outcome?.status === "ok" ? paysOf(outcome.payments) : []), [outcome]);
  const p = plans.ok ? plans.plans : EMPTY_PLANS;
  const rate = outcome?.status === "ok" ? outcome.today : null;
  const rateUnclear = outcome?.status === "ok" ? outcome.todayUnclear : undefined;
  const pots = loaded?.kind === "present" ? loaded.pots : null;
  const config = loaded?.kind === "present" ? loaded.config : null;
  // Safe to spend stands only on a current tax estimate: none, or one older than a payment, is never counted as zero
  // tax (Codex design R1 #1).
  const basis: TaxBasis = outcome?.status === "ok" ? taxBasis(taxSeen, { payments: outcome.payments, coverageFrom: outcome.coverage.from, complete: outcome.complete, unclassified: outcome.unclassified }) : { kind: "none" };
  const safe =
    pots && rate && plans.ok && basis.kind === "current"
      ? safeToSpend({ spendUnits: pots.spend, goalPotUnits: pots.goal, taxPotUnits: pots.tax, goalThisMonthUnits: goalThisMonth(pays, today), goals: p.goals, bills: p.bills, subs: p.subs, taxEstimateKobo: basis.seen.totalKobo, rate: rate.rate, today })
      : null;

  const head = (
    <div className="flex flex-col gap-1">
      <h1 className="h1">{hello ?? "Home"}</h1>
      {who.kind === "ready" && who.account.email && <p className="small muted">{who.account.email}</p>}
    </div>
  );

  let body: React.ReactNode = null;
  if (who.kind === "checking" || (who.kind === "ready" && (split.kind === "loading" || earnings.kind === "loading")))
    body = (
      <div className="flex flex-col items-center gap-3 py-10" role="status">
        <Loader />
        <span className="small muted">Reading your balance from Stellar testnet</span>
      </div>
    );
  else if (who.kind === "problem") body = <p className="msg msg-bad">{who.message}</p>;
  else if (who.kind === "no-wallet")
    body = (
      <Msg
        icon="i-wallet"
        h="Connect your wallet"
        p="Caracal does not know your passkey wallet on this browser yet. Open your wallet page to create or connect it, then come back."
        act={
          <a className="btn btn-green btn-sm" href="/wallet">
            Open your wallet
          </a>
        }
      />
    );
  else if (loaded && earnings.kind !== "loading") {
    // A failed payments read has no outcome; it is shown with Try again, never as a blank page.
    // The browser read a split but the server found none (an RPC behind, just after deploying): the reads disagree, so
    // that is a failed read with Try again, never "no split" (adversary d5).
    const failed = loaded.kind === "error" ? loaded.message : earnings.kind === "failed" ? earnings.message : outcome?.status === "unavailable" ? outcome.message : outcome?.status === "no-contract" && loaded.kind === "present" ? "Your split was read on Stellar testnet, but the payments service could not find it yet. Try again in a moment." : outcome?.status === "ok" && loaded.kind === "absent" ? "Caracal's payments service found your split, but this browser's read of the network did not yet. Try again in a moment." : null;
    if (failed)
      body = (
        <Msg
          icon="i-alert"
          h="This did not load"
          p={failed}
          act={
            <button className="btn btn-green btn-sm" type="button" onClick={retry}>
              Try again
            </button>
          }
        />
      );
    else if (!outcome) body = null;
    else if (loaded.kind === "absent" || (outcome.status === "no-contract" && loaded.kind !== "archived"))
      body = (
        <Msg
          icon="i-money"
          h="Set up your split"
          p="Your split contract shares each payment between Tax, Goal and Spend. Set it up once, with your passkey, and payments start building your pots."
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
  }

  if (!body && today && pots && config && who.kind === "ready" && outcome?.status === "ok") {
    const r = rate?.rate ?? null;
    const empty = pots.tax + pots.goal + pots.spend === ZERO;
    // "Nothing has arrived" only when the whole history was read and holds no payment; pots emptied by withdrawals are just empty.
    const never = empty && pays.length === 0 && outcome.complete;
    // What is held back that the Spend pot actually has: never more than the pot (as "How it adds up" works it out).
    const kept = safe ? safe.spendKobo - safe.safeKobo : null;
    const forWhat = safe
      ? [safe.billsKobo > ZERO ? "bills" : "", safe.subsKobo > ZERO ? "subscriptions" : "", safe.taxGapKobo > ZERO ? "tax" : "", safe.goalGapKobo > ZERO ? "savings" : ""]
          .filter(Boolean)
          .join(", ")
          .replace(/, ([^,]*)$/, " and $1")
      : "";
    const hero = (
      <section className="mo-hero mo-hero-spend" aria-labelledby="sts">
        <span className="flex items-center justify-between gap-2">
          <span className="mo-k" id="sts">
            Safe to spend
          </span>
          <span className="chip">{monthName(Number(today.slice(5, 7)) - 1)}</span>
        </span>
        {safe && r ? (
          <>
            <span className="mo-big num" aria-live="polite">
              <Amt ngn={<Big naira text={koboText(safe.safeKobo)} />} usdc={<><Big text={unitsText(safeUnitsOf(pots.spend, safe, r) ?? ZERO)} /><small>USDC</small></>} />
            </span>
            <span className="mo-sub num">
              at <R rate={r} />, CBN {shortDay(rate!.day)}
            </span>
            {empty || !forWhat || kept === ZERO ? (
              <p className="mo-sub">
                {empty
                  ? never
                    ? "Nothing has arrived in your split yet. Your first payment starts your pots."
                    : "Your pots are empty right now."
                  : !forWhat
                    ? "Nothing is set aside: add your bills, subscriptions and goals in Money and Safe to spend holds them back."
                    : `Your Spend pot is empty, so nothing is set aside for ${forWhat} yet.`}
              </p>
            ) : (
              <span className="mo-row">
                <span className="mo-stat">
                  <b className="num">
                    <N kobo={kept ?? ZERO} />
                  </b>
                  set aside in Spend for {forWhat}
                </span>
              </span>
            )}
            <div className="mo-acts">
              <button className="btn btn-sm mo-ghost" type="button" onClick={() => setHow(true)}>
                <Icon id="i-sum" className="ic-sm" />
                How it adds up
              </button>
              <a className="btn btn-sm mo-ghost" href="/cashout">
                <Icon id="i-cashout" className="ic-sm" />
                Cash out
              </a>
            </div>
          </>
        ) : (
          <>
            <span className="mo-big mo-na">{plans.ok && r && basis.kind !== "current" ? (basis.kind === "unclassified" ? "On hold" : "Needs a tax estimate") : "Not loaded"}</span>
            <span className="mo-sub">
              {!plans.ok
                ? "The plans saved in this browser could not be read. Open Money to see why."
                : !r
                  ? noRateText(rateUnclear)
                  : basis.kind !== "current"
                    ? taxWaitText(basis, (iso) => shortDay(lagosToday(new Date(iso))))
                    : ""}
            </span>
            {/* Cash out never waits on Safe to spend: /cashout reads its own balance (adversary d27). */}
            <div className="mo-acts">
              {/* No estimate can be made over USDC that is not a recorded payment, so no link to try (Codex design R2). */}
              {plans.ok && r && basis.kind !== "current" && basis.kind !== "unclassified" && (
                <a className="btn btn-secondary btn-sm" href="/tax">
                  Estimate your tax
                </a>
              )}
              <a className="btn btn-sm mo-ghost" href="/cashout">
                <Icon id="i-cashout" className="ic-sm" />
                Cash out
              </a>
            </div>
          </>
        )}
      </section>
    );

    const goal = p.goals[p.gi] ?? p.goals[0];
    const goalSaved = goal ? shareOf(pots.goal, goal.share) : ZERO;
    const potAmt = (units: bigint) => (r ? <Amt ngn={<N kobo={kobo(units, r)} />} usdc={<>{unitsText(units)} USDC</>} /> : <>{unitsText(units)} USDC</>);
    const potBig = (units: bigint) => <span className="ms-big">{r ? <Amt ngn={<Big naira text={koboText(kobo(units, r))} />} usdc={<Big text={unitsText(units)} />} /> : <Big text={unitsText(units)} />}</span>;
    const spendBps = 10_000 - config.taxBps - config.goalBps;
    const potList = (
      <section aria-labelledby="pots-h" className="flex flex-col gap-3">
        <div className="mo-sec-h">
          <h2 className="h2" id="pots-h">
            Pots <span className="mo-count num">3</span>
          </h2>
          <a className="link" href="/money#savings">
            Edit split
          </a>
        </div>
        <div className="mo-stack">
          <StackCard id="tax" open={open} onToggle={(id) => setOpen((o) => (o === id ? null : id))} icon="i-tax" name="Tax" sub={`${bpsText(config.taxBps)}% of each payment`} amt={potBig(pots.tax)}>
            <p className="num">{potAmt(pots.tax)}</p>
            <p className="mo-note">
              An estimate, not tax advice.{" "}
              <a className="link" href="/tax">
                See tax estimate
              </a>
            </p>
          </StackCard>
          <StackCard id="goal" open={open} onToggle={(id) => setOpen((o) => (o === id ? null : id))} icon="i-goal" name="Goal" sub={`${bpsText(config.goalBps)}% of each payment`} amt={potBig(pots.goal)}>
            <p className="num">{potAmt(pots.goal)}</p>
            {goal && (
              <span className="mo-progress" aria-hidden="true">
                <i style={{ width: `${Math.min(100, Number((goalSaved * BigInt(100)) / goal.target))}%` }} />
              </span>
            )}
            <p className="mo-note">
              {!plans.ok ? "The plans saved in this browser could not be read. " : goal ? `${goal.name}, ${Math.min(100, Number((goalSaved * BigInt(100)) / goal.target))}% of ${unitsText(goal.target)} USDC. ` : "No goal yet. "}
              <a className="link" href="/money#savings">
                {!plans.ok ? "Open Money" : goal ? "Edit goal" : "Set a goal"}
              </a>
            </p>
          </StackCard>
          <StackCard id="spend" open={open} onToggle={(id) => setOpen((o) => (o === id ? null : id))} icon="i-wallet" name="Spend" sub={`${bpsText(spendBps)}% of each payment`} amt={potBig(pots.spend)}>
            <p className="num">{potAmt(pots.spend)}</p>
            <p className="mo-note">
              {pots.spend === ZERO ? "Nothing here yet. " : ""}
              <a className="link" href="/money#spending">
                See Safe to spend
              </a>
            </p>
          </StackCard>
        </div>
      </section>
    );

    const months = lastMonths(pays, today, 6);
    const max = months.reduce((a, m) => (m.units > a ? m.units : a), ZERO);
    const nowM = months[5]!;
    const prevM = months[4]!;
    const yearUnits = pays.filter((x) => inYearSoFar(x, today)).reduce((a, x) => a + x.units, ZERO);
    const yearCount = pays.filter((x) => inYearSoFar(x, today)).length;
    // Only months Caracal read whole are named as such (adversary d13): older payments are past the RPC's window.
    const readFrom = lagosDayOf(outcome.coverage.from);
    const readWhole = (first: string) => outcome.complete || readsWholeFrom(outcome.coverage.from, first);
    const monthWhole = readWhole(`${nowM.key}-01`);
    const prevWhole = readWhole(`${prevM.key}-01`);
    const yearWhole = readWhole(`${today.slice(0, 4)}-01-01`);
    const mo = (key: string) => monthName(Number(key.slice(5)) - 1).slice(0, 3);
    /** A month Caracal could not read is "not read" and draws no bar; one read in part is named "since <day>" (adversary d31). */
    const readOf = (key: string) => monthRead(key, outcome.complete, outcome.coverage.from);
    const barWords = (m: { key: string; units: bigint }, unit: string) =>
      readOf(m.key) === "none" ? "not read" : `${unitsText(m.units)}${unit}${readOf(m.key) === "part" ? ` since ${shortDay(lagosDayOf(outcome.coverage.from))}` : ""}`;
    const chart = (
      <section className="mo-hero" aria-labelledby="chart-h">
        <span className="flex items-center justify-between gap-2">
          <b className="h3" id="chart-h">
            Money in
          </b>
          <span className="chip">Last 6 months</span>
        </span>
        {pays.length === 0 ? (
          <p className="small muted">{outcome.complete ? "No money in yet. Each payment you receive builds up here month by month." : `No payments since ${shortDay(lagosDayOf(outcome.coverage.from))}. Caracal cannot read older ones yet.`}</p>
        ) : (
          <>
            <div className="mo-bars" role="img" aria-label={`USDC received per month: ${months.map((m) => `${mo(m.key)} ${barWords(m, "")}`).join(", ")}`}>
              {months.map((m, i) => (
                <div key={m.key} className={`mo-bar ${i === 5 ? "now" : ""}`} style={{ "--h": `${readOf(m.key) !== "none" && max > ZERO ? Math.max(4, Number((m.units * BigInt(100)) / max)) : 0}%` } as React.CSSProperties} title={`${mo(m.key)}: ${barWords(m, " USDC")}`}>
                  {i === 5 && <span className="mo-bar-tag num">{unitsText(m.units)}</span>}
                  <span className="mo-bar-l">{mo(m.key)}</span>
                </div>
              ))}
            </div>
            <span className="mo-row num">
              <span className="mo-stat">
                <b>{unitsText(nowM.units)} USDC</b>
                {monthWhole ? "this month" : `since ${shortDay(readFrom)}`}
                {monthWhole && prevWhole && prevM.units > ZERO ? `, ${monthChangeText(nowM.units, prevM.units)} ${monthName(Number(prevM.key.slice(5)) - 1)}` : ""}
              </span>
              <span className="mo-stat">
                <b>{unitsText(yearUnits)} USDC</b>
                {yearWhole ? `so far in ${today.slice(0, 4)}` : `since ${shortDay(readFrom)}`}, {yearCount} {yearCount === 1 ? "payment" : "payments"}
              </span>
            </span>
          </>
        )}
      </section>
    );

    const latest = pays.slice(0, 5);
    const paid = (
      <section aria-labelledby="paid-h" className="flex flex-col gap-2">
        <div className="mo-sec-h">
          <h2 className="h2" id="paid-h">
            Paid <span className="mo-count num">{pays.length}</span>
          </h2>
          {pays.length > 0 && (
            <a className="link" href="/money#earnings">
              See all
            </a>
          )}
        </div>
        {latest.length === 0 ? (
          <p className="small muted">{outcome.complete ? "No payments yet. Payments into your split show here as they arrive." : `No payments since ${shortDay(lagosDayOf(outcome.coverage.from))}. Caracal cannot read older ones yet.`}</p>
        ) : (
          <ul className="list">
            {latest.map((x) => (
              <li key={x.id}>
                <a className="mo-li" href={explorerLink("tx", x.txHash)} target="_blank" rel="noopener noreferrer">
                  <span className="mo-lic green">{payerInitials(x.from)}</span>
                  <span className="mo-lt">
                    <b>
                      {x.from.slice(0, 4)}…{x.from.slice(-4)}
                    </b>
                    <span>
                      {x.invoiceRef ? `${x.invoiceRef}, ` : ""}
                      {shortDay(x.date)}
                    </span>
                  </span>
                  <span className="mo-end">
                    <b className="num">+{x.kobo !== null ? <Amt ngn={<N kobo={x.kobo} />} usdc={<>{unitsText(x.units)} USDC</>} /> : `${unitsText(x.units)} USDC`}</b>
                    <small>{unitsText(x.units)} USDC</small>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    );

    const walletPanel = (
      <section className="card flex flex-col gap-3" aria-labelledby="wal-h">
        <div className="flex items-center justify-between gap-2">
          <h2 className="h2" id="wal-h">
            Wallet
          </h2>
          <span className="badge-testnet">Test money</span>
        </div>
        <dl className="flex flex-col gap-2 small">
          {who.account.email && (
            <div className="flex justify-between gap-3">
              <dt className="muted">Signed in</dt>
              <dd>{who.account.email}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <dt className="muted">Address</dt>
            <dd className="flex items-center gap-1.5">
              <span className="addr num" title={who.wallet}>
                {who.wallet.slice(0, 4)}…{who.wallet.slice(-4)}
              </span>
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
            </dd>
          </div>
        </dl>
        <p className="flex items-start gap-2 small">
          <Icon id="i-shield" className="ic-sm" />
          <span>Only your passkey can move money in this wallet. Google only identifies your account, and Caracal pays network fees and nothing else.</span>
        </p>
      </section>
    );

    body = (
      <div className="mo-panel">
        <div className="mo-col">
          {hero}
          {potList}
        </div>
        <div className="mo-col">
          {chart}
          {paid}
          {walletPanel}
        </div>
      </div>
    );

    return (
      <main className="page mo-page">
        {head}
        {body}
        <Sheet open={how} onClose={() => setHow(false)} title="How it adds up">
          {safe && r && <HowItAddsUp safe={safe} spendUnits={pots.spend} rate={r} rateDay={rate!.day} taxAsOf={taxSeen?.asOf ?? null} />}
        </Sheet>
        {snack}
      </main>
    );
  }

  return (
    <main className="page mo-page">
      {head}
      {body}
      {snack}
    </main>
  );
}

function HowItAddsUp({ safe, spendUnits, rate, rateDay, taxAsOf }: { safe: NonNullable<ReturnType<typeof safeToSpend>>; spendUnits: bigint; rate: string; rateDay: string; taxAsOf: string | null }) {
  const row = (name: string, sub: string | null, k: bigint, minus = true) => (
    <div className="mo-rr" role="row">
      <span className="mo-lt" role="cell">
        <b>{name}</b>
        {sub && <span>{sub}</span>}
      </span>
      <span className="v" role="cell">
        {minus ? "−" : ""}
        <N kobo={k} />
      </span>
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="mo-rcpt num" role="table" aria-label="How Safe to spend is worked out">
        {row("Spend pot", `${unitsText(spendUnits)} USDC`, safe.spendKobo, false)}
        {row("Bills", "This month's share", safe.billsKobo)}
        {safe.subsKobo > ZERO && row("Subscriptions", "This month's share", safe.subsKobo)}
        {safe.goalGapKobo > ZERO && row("Your goals", `${unitsText(safe.goalGapUnits)} USDC still to save this month`, safe.goalGapKobo)}
        {safe.taxGapKobo > ZERO && row("Tax", "What the Tax pot does not cover", safe.taxGapKobo)}
        <div className="mo-rr mo-rt" role="row">
          <span className="mo-lt" role="cell">
            <b>Safe to spend</b>
          </span>
          <span className="v" role="cell">
            <N kobo={safe.safeKobo} />
          </span>
        </div>
      </div>
      <p className="mo-note">
        Held back money stays in your Spend pot. Nothing is moved; it is just not counted as spendable. Naira at <R rate={rate} /> per USD, CBN official rate, {shortDay(rateDay)}.{" "}
        {taxAsOf ? `Tax is your estimate of ${shortDay(lagosToday(new Date(taxAsOf)))}, an estimate, not tax advice.` : "Tax is an estimate, not tax advice."}
      </p>
    </div>
  );
}
