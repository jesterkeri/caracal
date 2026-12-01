"use client";

// Home (design/site/home.html): Safe to spend and how it adds up, the three pots, money in over the last six months,
// the latest payments and the wallet. All of it read live, as the Money page reads it (lib/money/use-money.ts).
// Cash out links to /cashout; Receive money offers an invoice or the wallet address (receive.tsx). Left out: the Unpaid invoices tab (Home does not read invoices).
// Left out until after submission (Joshua, 28 Nov): Money arrived.

import CaracalMark from "@/components/caracal-mark";
import { useMemo, useState } from "react";
import "../money/money.css";
import { Amt, Loader, Sheet, useToast } from "@/components/ui";
import { koboText, monthName, noRateText, shortDay, unitsText } from "@/lib/money/format";
import { goalThisMonth, inYearSoFar, lagosDayOf, lagosToday, lastMonths, monthRead, payerInitials, paysOf, readsWholeFrom } from "@/lib/money/derive";
import { useGreeting, useLagosToday } from "@/lib/money/use-today";
import { HELD_KEEP, heldRowsUnits, receiptUnits, safeToSpend, safeUnitsOf, shareOf, type Sub } from "@/lib/money/math";
import { EMPTY_PLANS, taxBasis, taxWaitText, type TaxBasis } from "@/lib/money/plans";
import { useMoney } from "@/lib/money/use-money";
import { bpsText } from "@/lib/split/amounts";
import { MONEY_SPLIT_HREF } from "@/lib/split/prefill";
import { explorerLink } from "@/lib/stellar/config";
import { Big, N, R, kobo } from "../money/parts";
import { GreetName } from "@/components/app-nav";
import { ReceiveMoney } from "./receive";
import { GreetIcon, HeroBg, Ic, PeekingCat, Shape, MonthList, Wavy, WideBody, WideToggle, dayPartOf, longDay } from "@/components/design/parts";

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
  const [chartOpen, setChartOpen] = useState(false);
  const [snack] = useToast();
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

  const part = dayPartOf(hello);
  // The page head (design/site/home.html .page-head): the greeting with its sun or moon, the date, and on a laptop the one
  // tonal action, Cash out to naira. Cash out never waits on Safe to spend: /cashout reads its own balance (adversary d27).
  const head = (
    <div className="page-head">
      <div>
        <h1 id="title">
          <span id="greet">
            {hello ?? "Home"}
            {hello && <GreetName />}
          </span>
          {hello && <GreetIcon part={part} />}
        </h1>
        {today && <p className="date">{longDay(today)}</p>}
      </div>
      <a className="head-mark" href="/home" aria-label="Caracal home">
        <CaracalMark className="mark brand-mark" />
        <span>Caracal</span>
      </a>
      <div className="head-actions">
        <ReceiveMoney wallet={who.kind === "ready" ? who.wallet : who.kind === "checking" ? "checking" : null} />
        <a className="btn btn-tonal-brown sl" href="/cashout">
          <Ic id="i-cashout" />
          Cash out to naira
        </a>
      </div>
    </div>
  );

  /** A message in the design's folder card: a shape, a title, a line and the one way on. */
  const note = (shape: string, icon: string, h: string, p: string, act: React.ReactNode) => (
    <section className="folder a-pay" aria-label={h}>
      <div className="fbody" style={{ borderTopLeftRadius: "var(--radius-2xl)" }}>
        <div className="empty">
          <Shape shape={shape} icon={icon} />
          <h3>{h}</h3>
          <p>{p}</p>
          {act}
        </div>
      </div>
    </section>
  );
  const failedNote = (message: string, act: React.ReactNode) => (
    <section className="folder a-pay" aria-label="This did not load">
      <div className="fbody" style={{ borderTopLeftRadius: "var(--radius-2xl)" }}>
        <div className="err">
          <Ic id="i-alert" cls="i" />
          <div>
            <h3>This did not load</h3>
            <p>{message}</p>
            {act}
          </div>
        </div>
      </div>
    </section>
  );

  let body: React.ReactNode = null;
  if (who.kind === "checking" || (who.kind === "ready" && (split.kind === "loading" || earnings.kind === "loading")))
    body = (
      <div className="home">
        <div className="hero-wrap a-hero">
          <PeekingCat part={part} />
          <section className="hero" aria-label="Safe to spend">
            <HeroBg notch={false} />
            <div className="hero-top">
              <span className="hero-label">Safe to spend</span>
            </div>
            <Loader />
            <p className="hero-sub" role="status">
              Reading your balance from Stellar testnet
            </p>
          </section>
        </div>
      </div>
    );
  else if (who.kind === "problem") body = <div className="home">{failedNote(who.message, null)}</div>;
  else if (who.kind === "no-wallet")
    body = (
      <div className="home">
        {note(
          "s-clover4",
          "i-wallet",
          "Connect your wallet",
          "Caracal does not know your passkey wallet on this browser yet. Open your wallet page to create or connect it, then come back.",
          <a className="btn btn-ink btn-sm sl" href="/wallet">
            Open your wallet
          </a>,
        )}
      </div>
    );
  else if (loaded && earnings.kind !== "loading") {
    // A failed payments read has no outcome; it is shown with Try again, never as a blank page.
    // The browser read a split but the server found none (an RPC behind, just after deploying): the reads disagree, so
    // that is a failed read with Try again, never "no split" (adversary d5).
    const failed = loaded.kind === "error" ? loaded.message : earnings.kind === "failed" ? earnings.message : outcome?.status === "unavailable" ? outcome.message : outcome?.status === "no-contract" && loaded.kind === "present" ? "Your split was read on Stellar testnet, but the payments service could not find it yet. Try again in a moment." : outcome?.status === "ok" && loaded.kind === "absent" ? "Caracal's payments service found your split, but this browser's read of the network did not yet. Try again in a moment." : null;
    if (failed)
      body = (
        <div className="home">
          {failedNote(
            failed,
            <button className="btn btn-ink btn-sm sl" type="button" onClick={retry}>
              Try again
            </button>,
          )}
        </div>
      );
    else if (!outcome) body = null;
    else if (loaded.kind === "absent" || (outcome.status === "no-contract" && loaded.kind !== "archived"))
      body = (
        <div className="home">
          {note(
            "s-clover4",
            "i-pie",
            "Set up your split",
            "Your split contract shares each payment between Tax, Goal and Spend. Set it up once, with your passkey, and payments start building your pots.",
            <a className="btn btn-ink btn-sm sl" href="/split">
              Set up your split
            </a>,
          )}
        </div>
      );
    else if (loaded.kind === "archived")
      body = (
        <div className="home">
          {note(
            "s-clover4",
            "i-alert",
            "Your split needs restoring",
            "Your split contract's data expired on the network. Restore it on your split page; your money is still there.",
            <a className="btn btn-ink btn-sm sl" href="/split">
              Open your split
            </a>,
          )}
        </div>
      );
  }

  if (!body && today && pots && config && who.kind === "ready" && outcome?.status === "ok") {
    const r = rate?.rate ?? null;
    const empty = pots.tax + pots.goal + pots.spend === ZERO;
    // Joshua, 1 Dec: without a current tax estimate the card shows the Spend pot balance, never a tax prompt.
    const potOnly = !safe && !!r && plans.ok && basis.kind !== "current";
    // "Nothing has arrived" only when the whole history was read and holds no payment; pots emptied by withdrawals are just empty.
    const never = empty && pays.length === 0 && outcome.complete;
    // What is held back that the Spend pot actually has: never more than the pot (as "How it adds up" works it out).
    const kept = safe ? safe.spendKobo - safe.safeKobo : null;
    // In USDC, the same figure as the sheet's receipt: Spend pot less Safe to spend, each to the cent (adversary p11).
    const keptRc = safe && r ? receiptUnits(pots.spend, safe, heldRowsUnits(safe, p.subs, r), r, HELD_KEEP) : null;
    const forWhat = safe
      ? [safe.billsKobo > ZERO ? "bills" : "", safe.subsKobo > ZERO ? "subscriptions" : "", safe.taxGapKobo > ZERO ? "tax" : "", safe.goalGapKobo > ZERO ? "savings" : ""]
          .filter(Boolean)
          .join(", ")
          .replace(/, ([^,]*)$/, " and $1")
      : "";
    // The wavy bar: how much of the Spend pot is free to spend.
    const freeShare = safe && safe.spendKobo > ZERO ? Number((safe.safeKobo * BigInt(1000)) / safe.spendKobo) / 1000 : 0;
    const hero = (
      <div className="hero-wrap a-hero">
        <PeekingCat part={part} droop={never} />
        <section className="hero" aria-labelledby="sts">
          <HeroBg notch={!!(safe && r)} />
          <div className="hero-top">
            <span className="hero-label" id="sts">
              {safe && r ? "Safe to spend" : "Spend pot balance"}
            </span>
            <span className="hero-chip">{monthName(Number(today.slice(5, 7)) - 1)}</span>
          </div>
          {potOnly ? (
            <>
              <span className="money-hero num" id="hero-num" aria-live="polite">
                <Amt ngn={<Big naira text={koboText(kobo(pots.spend, r))} />} usdc={<><Big text={unitsText(pots.spend)} /><span className="cur-u">USDC</span></>} />
              </span>
              <p className="hero-sub num">
                <b>
                  <Amt swap ngn={<N kobo={kobo(pots.spend, r)} />} usdc={<>{unitsText(pots.spend)} USDC</>} />
                </b>{" "}
                at <R rate={r} />, CBN {shortDay(rate!.day)}
              </p>
              {/* Not Safe to spend: nothing is taken off without a current tax estimate (Codex release R6 #1). */}
              <p className="hero-empty num">Bills, subscriptions, goals and tax are not taken off this balance yet.</p>
            </>
          ) : safe && r ? (
            <>
              <span className="money-hero num" id="hero-num" aria-live="polite">
                <Amt ngn={<Big naira text={koboText(safe.safeKobo)} />} usdc={<><Big text={unitsText(safeUnitsOf(pots.spend, safe, r) ?? ZERO)} /><span className="cur-u">USDC</span></>} />
              </span>
              <p className="hero-sub num">
                <b>
                  <Amt swap ngn={<N kobo={safe.safeKobo} />} usdc={<>{unitsText(safeUnitsOf(pots.spend, safe, r) ?? ZERO)} USDC</>} />
                </b>{" "}
                at <R rate={r} />, CBN {shortDay(rate!.day)}
              </p>
              {empty || !forWhat || kept === ZERO ? (
                <p className="hero-empty num">
                  {empty
                    ? never
                      ? "Nothing has arrived in your split yet. Your first payment starts your pots."
                      : "Your pots are empty right now."
                    : !forWhat
                      ? "Nothing is set aside: add your bills, subscriptions and goals in Money and Safe to spend holds them back."
                      : `Your Spend pot is empty, so nothing is set aside for ${forWhat} yet.`}
                </p>
              ) : (
                <>
                  <Wavy p={freeShare} />
                  <ul className="hero-legend num">
                    <li className="hero-kept">
                      <span className="dot dot-bills" />
                      Set aside in Spend for {forWhat}{" "}
                      <b>
                        <Amt ngn={<N kobo={kept ?? ZERO} />} usdc={<>{unitsText(keptRc ? keptRc.pot - keptRc.safe : ZERO)} USDC</>} />
                      </b>
                    </li>
                  </ul>
                </>
              )}
            </>
          ) : (
            <>
              <span className="money-hero hero-na">{plans.ok && r && basis.kind !== "current" ? (basis.kind === "unclassified" ? "On hold" : "Needs a tax estimate") : "Not loaded"}</span>
              <p className="hero-sub">
                {!plans.ok
                  ? "The plans saved in this browser could not be read. Open Money to see why."
                  : !r
                    ? noRateText(rateUnclear)
                    : basis.kind !== "current"
                      ? taxWaitText(basis, (iso) => shortDay(lagosToday(new Date(iso))))
                      : ""}
              </p>
              {/* No estimate can be made over USDC that is not a recorded payment, so no link to try (Codex design R2). */}
              {plans.ok && r && basis.kind !== "current" && basis.kind !== "unclassified" && (
                <a className="btn btn-card btn-sm sl hero-act" href="/tax">
                  Estimate your tax
                </a>
              )}
            </>
          )}
        </section>
        {safe && r && (
          <button className="hero-fab sl" type="button" aria-label="See how safe to spend is worked out" onClick={() => setHow(true)}>
            <Ic id="i-sum" />
            <span className="hf-l" aria-hidden="true">
              How?
            </span>
          </button>
        )}
      </div>
    );

    const goal = p.goals[p.gi] ?? p.goals[0];
    const goalSaved = goal ? shareOf(pots.goal, goal.share) : ZERO;
    const goalPct = goal ? Math.min(100, Number((goalSaved * BigInt(100)) / goal.target)) : 0;
    const mini = (units: bigint) => (r ? <Amt ngn={<N kobo={kobo(units, r)} />} usdc={<>{unitsText(units)} USDC</>} /> : <>{unitsText(units)} USDC</>);
    const swapped = (units: bigint) => (r ? <Amt swap ngn={<N kobo={kobo(units, r)} />} usdc={<>{unitsText(units)} USDC</>} /> : null);
    const bigAmt = (units: bigint) => (r ? <Amt ngn={<Big naira text={koboText(kobo(units, r))} />} usdc={<><Big text={unitsText(units)} /><span className="cur-u">USDC</span></>} /> : <><Big text={unitsText(units)} /><span className="cur-u">USDC</span></>);
    const spendBps = 10_000 - config.taxBps - config.goalBps;
    const pot = (id: string, cls: string, shape: string, icon: string, name: string, bps: number, units: bigint, extra: React.ReactNode, foot: React.ReactNode) => {
      const on = open === id;
      return (
        <div className={`pcard ${cls}`} data-pot={id} data-open={on} key={id}>
          <button className="pc-toggle sl" type="button" aria-expanded={on} aria-controls={`pot-${id}`} onClick={() => setOpen((o) => (o === id ? null : id))}>
            <Shape shape={shape} icon={icon} />
            <span className="pc-title">
              <b>{name}</b>
              <small>{bpsText(bps)}% of each payment</small>
            </span>
            <span className="pc-mini num">{mini(units)}</span>
          </button>
          {/* A closed pot's body is clipped to nothing at every width, so it leaves the tab order and the accessibility tree (adversary p27, as Money's cards in Codex design R1) */}
          <div className="pc-more" id={`pot-${id}`} inert={!on}>
            <div>
              <span className="pc-amt num">
                <span className="big">{bigAmt(units)}</span>
                <span>{swapped(units)}</span>
              </span>
              {extra}
              <span className="pc-foot">{foot}</span>
            </div>
          </div>
        </div>
      );
    };
    const potList = (
      <section className="a-pots" aria-labelledby="pots-h">
        <div className="section-head">
          <h2 id="pots-h">
            Pots <span className="count">3</span>
          </h2>
          <a className="link-btn sl" href={MONEY_SPLIT_HREF}>
            Edit split <Ic id="i-chev" />
          </a>
        </div>
        <div className="stack">
          {pot(
            "tax",
            "pc-tax",
            "s-cookie9",
            "i-tax",
            "Tax",
            config.taxBps,
            pots.tax,
            null,
            <>
              <span>An estimate, not tax advice</span>
            </>,
          )}
          {pot(
            "goal",
            "pc-goal",
            "s-clover4",
            "i-goal",
            "Goal",
            config.goalBps,
            pots.goal,
            goal ? <Wavy p={goalPct / 100} /> : null,
            <>
              <span>{!plans.ok ? "The plans saved in this browser could not be read" : goal ? `${goal.name}, ${goalPct}% of ${unitsText(goal.target)} USDC` : "No goal yet"}</span>
              <a className="pc-open" href="/money#savings">
                {!plans.ok ? "Open Money" : goal ? "Edit goal" : "Set a goal"} <Ic id="i-chev" />
              </a>
            </>,
          )}
          {pot(
            "spend",
            "pc-spend",
            "s-sunny8",
            "i-wallet",
            "Spend",
            spendBps,
            pots.spend,
            null,
            <>
              <span>{pots.spend === ZERO ? "Nothing here yet" : ""}</span>
            </>,
          )}
        </div>
        {/* Outside the stacked cards, so the next card, the tab bar and the + button never sit over them */}
        <div className="pot-links">
          <a className="pc-open" href="/tax">
            See tax estimate <Ic id="i-chev" />
          </a>
          <a className="pc-open" href="/money#spending">
            See Safe to spend <Ic id="i-chev" />
          </a>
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
    const pctOf = (units: bigint) => (max > ZERO ? Number((units * BigInt(100)) / max) : 0);
    const change = monthWhole && prevWhole && prevM.units > ZERO ? monthChangeText(nowM.units, prevM.units) : null;
    const chart = (
      <section className="chart-card glass a-chart is-fixed" data-open={chartOpen} aria-labelledby="chart-h">
        <WideToggle className="chart-toggle sl" controls="chart-more" open={chartOpen} onToggle={() => setChartOpen(!chartOpen)}>
          <Shape shape="s-cookie6" icon="i-chart" cls="ct-icon" />
          <span className="ct-text">
            <b id="chart-h">Money in</b>
            <small className="num">
              {/* Said only of what was read (adversary p2): a partial history names its window, and a month read in part says since when. */}
              {pays.length === 0
                ? outcome.complete
                  ? "Nothing received yet"
                  : `No payments since ${shortDay(readFrom)}`
                : monthWhole
                  ? `${unitsText(nowM.units)} USDC in ${monthName(Number(nowM.key.slice(5)) - 1)}`
                  : `${unitsText(nowM.units)} USDC since ${shortDay(readFrom)}`}
            </small>
          </span>
          <span className="ct-mini" aria-hidden="true">
            {months.map((m, i) => (
              <span key={m.key} style={{ height: `${readOf(m.key) === "none" || max === ZERO ? 0 : Math.max(4, pctOf(m.units))}%` }} className={i === 5 ? "on" : ""} />
            ))}
          </span>
          <span className="chip ct-chip">Last 6 months</span>
          <span className="ct-chev" aria-hidden="true">
            <Ic id="i-chev" />
          </span>
        </WideToggle>
        {/* Closed on a phone, the chart is clipped to nothing, so it leaves the accessibility tree; laptops always draw it open (adversary p22) */}
        <WideBody className="chart-more" id="chart-more" open={chartOpen}>
          <div>
            <div className="chart-meta">
              <span className="chip">Last 6 months</span>
            </div>
            {pays.length === 0 ? (
              <div className="chart-empty">
                <Shape shape="s-clover4" icon="i-chart" />
                {outcome.complete && <h3>No money in yet</h3>}
                <p>{outcome.complete ? "Each payment you receive builds up here month by month." : `No payments since ${shortDay(lagosDayOf(outcome.coverage.from))}. Caracal cannot read older ones yet.`}</p>
              </div>
            ) : (
              <>
                <div className="bars grow" role="img" aria-label={`USDC received per month: ${months.map((m) => `${mo(m.key)} ${barWords(m, "")}`).join(", ")}`}>
                  {months.map((m, i) => (
                    <div key={m.key} className={`bar-col ${i === 5 ? "" : "past-col"}`} style={{ "--h": `${readOf(m.key) === "none" ? 0 : m.units === ZERO || max === ZERO ? 16 : Math.max(18, pctOf(m.units))}%`, "--i": i } as React.CSSProperties} title={`${mo(m.key)}: ${barWords(m, " USDC")}`}>
                      {/* As on Money (adversary p3, p5): an unread month no bar, a month read as 0.00 a short pill holding its name, a month with money taller. */}
                      <div className={`bar ${i === 5 ? "now" : "past"} ${readOf(m.key) === "none" || m.units === ZERO ? "zero" : ""} ${readOf(m.key) === "none" ? "off" : ""}`}>
                        {readOf(m.key) !== "none" && <span className="bar-lbl">{mo(m.key)}</span>}
                      </div>
                      {readOf(m.key) === "none" && <span className="bar-lbl bar-off">{mo(m.key)}</span>}
                      {i === 5 && (
                        <>
                          <span className="bar-stem" aria-hidden="true" />
                          <span className="bar-tag num">
                            {m.units > ZERO && (
                              <span className="disc disc-green">
                                <Ic id="i-ne" />
                              </span>
                            )}
                            {unitsText(m.units)} USDC
                          </span>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <div className="chart-stats num">
                  <div>
                    <small>{monthWhole ? "This month" : `Since ${shortDay(readFrom)}`}</small>
                    <b>{unitsText(nowM.units)} USDC</b>
                    {change && (
                      // "same as" draws no arrow: neither up nor down (adversary p15)
                      <span className={`trend ${change.startsWith("down") ? "down" : change.startsWith("up") ? "up" : "flat"}`}>
                        {change.startsWith("down") ? <Ic id="i-down" /> : change.startsWith("up") ? <Ic id="i-ne" /> : null}
                        {change} {monthName(Number(prevM.key.slice(5)) - 1)}
                      </span>
                    )}
                  </div>
                  <div>
                    <small>{yearWhole ? `So far in ${today.slice(0, 4)}` : `Since ${shortDay(readFrom)}`}</small>
                    <b>{unitsText(yearUnits)} USDC</b>
                    {/* No payment this year is not a rise: a neutral chip without an arrow (adversary p17) */}
                    <span className={`trend ${yearCount > 0 ? "up" : "flat"}`}>
                      {yearCount > 0 && <Ic id="i-ne" />}
                      {yearCount} {yearCount === 1 ? "payment" : "payments"}
                    </span>
                  </div>
                </div>
                {/* The bars' amounts are otherwise only in a hover title, which a touch or keyboard user never sees (adversary p24) */}
                <MonthList label="USDC received per month" rows={months.map((m) => ({ key: m.key, month: monthName(Number(m.key.slice(5)) - 1), words: barWords(m, " USDC") }))} />
              </>
            )}
          </div>
        </WideBody>
      </section>
    );

    const latest = pays.slice(0, 5);
    const paid = (
      <section className="folder a-pay" data-tab="paid" aria-label="Payments">
        <div className="ftabs" role="tablist">
          <button className="ftab" role="tab" type="button" aria-selected="true">
            Paid <span className="count">{pays.length}</span>
          </button>
          {pays.length > 0 && (
            <a className="link-btn sl" href="/money#earnings" aria-label="See all payments">
              <span className="lbl">See all</span>
              <Ic id="i-chev" />
            </a>
          )}
        </div>
        <div className="fbody" role="tabpanel">
          {latest.length === 0 ? (
            <div className="empty">
              <Shape shape="s-clover4" icon="i-invoice" />
              {outcome.complete && <h3>No payments yet</h3>}
              <p>{outcome.complete ? "Payments into your split show here as they arrive." : `No payments since ${shortDay(lagosDayOf(outcome.coverage.from))}. Caracal cannot read older ones yet.`}</p>
            </div>
          ) : (
            <>
              <div className="pay-head" aria-hidden="true">
                <span>Client</span>
                <span>Invoice</span>
                <span>Paid</span>
                <span>Received</span>
              </div>
              <ul className="pay-list">
                {latest.map((x) => (
                  <li key={x.id}>
                    <a className="pay-row sl" href={explorerLink("tx", x.txHash)} target="_blank" rel="noopener noreferrer">
                      <span className="who" aria-hidden="true">
                        {payerInitials(x.from)}
                      </span>
                      <span className="pay-main">
                        <b>
                          {x.from.slice(0, 4)}…{x.from.slice(-4)}
                        </b>
                        <span>
                          {x.invoiceRef ? `${x.invoiceRef}, ` : ""}
                          {shortDay(x.date)}
                        </span>
                      </span>
                      <span className="pay-col">{x.invoiceRef || "No invoice"}</span>
                      <span className="pay-col">{shortDay(x.date)}</span>
                      <span className="pay-amt num">
                        <b>+{x.kobo !== null ? <Amt ngn={<N kobo={x.kobo} />} usdc={<>{unitsText(x.units)} USDC</>} /> : `${unitsText(x.units)} USDC`}</b>
                        <span>{x.kobo !== null ? <Amt swap ngn={<N kobo={x.kobo} />} usdc={<>{unitsText(x.units)} USDC</>} /> : null}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    );

    body = (
      <div className="home">
        {hero}
        {potList}
        {chart}
        {paid}
      </div>
    );

    return (
      <main className="main" id="main" tabIndex={-1}>
        {head}
        {body}
        <Sheet open={how} onClose={() => setHow(false)} labelledBy="sheet-title">
          {safe && r && <HowItAddsUp safe={safe} subs={p.subs} spendUnits={pots.spend} rate={r} rateDay={rate!.day} taxAsOf={taxSeen?.asOf ?? null} onClose={() => setHow(false)} />}
        </Sheet>
        {snack}
      </main>
    );
  }

  return (
    <main className="main" id="main" tabIndex={-1}>
      {head}
      {body}
      {snack}
    </main>
  );
}

/** The held-back rows of "How it adds up", in the order shown (Bills, Subscriptions, Your goals, Tax), in exact USDC; goals are kept in USDC already. */

/** The "How it adds up" sheet (design/site/home.html #sheet: the answer first with its ring, then one calm breakdown). */
function HowItAddsUp({ safe, subs, spendUnits, rate, rateDay, taxAsOf, onClose }: { safe: NonNullable<ReturnType<typeof safeToSpend>>; subs: Sub[]; spendUnits: bigint; rate: string; rateDay: string; taxAsOf: string | null; onClose: () => void }) {
  // In USDC every figure of the receipt is to the cent and they add up: Spend pot less the held-back rows is Safe to spend,
  // and the set-aside figure on Home is the same rows' total (adversary p10, p11).
  const held = [safe.billsKobo, safe.subsKobo, safe.goalGapKobo, safe.taxGapKobo];
  const rc = receiptUnits(spendUnits, safe, heldRowsUnits(safe, subs, rate), rate, HELD_KEEP);
  const both = (k: bigint, u: bigint | undefined) => (u === undefined ? <N kobo={k} /> : <Amt ngn={<N kobo={k} />} usdc={<>{unitsText(u)} USDC</>} />);
  const share = safe.spendKobo > ZERO ? Math.max(0, Math.min(100, Number((safe.safeKobo * BigInt(100)) / safe.spendKobo))) : 0;
  const C = 2 * Math.PI * 24;
  const row = (href: string, icon: string, tint: string, name: string, sub: string, i: number) => (
    <a className="sts-row sl" href={href}>
      <span className={`sts-ic ${tint}`} aria-hidden="true">
        <Ic id={icon} />
      </span>
      <span className="sts-lt">
        <b>{name}</b>
        <small>{sub}</small>
      </span>
      <span className="sts-v">−{both(held[i]!, rc?.rows[i])}</span>
      <Ic id="i-chev" cls="i-sm sts-chev" />
    </a>
  );
  return (
    <>
      <div className="sts-head">
        <h2 id="sheet-title">How it adds up</h2>
        <button className="sts-x sl" type="button" aria-label="Close" onClick={onClose}>
          <Ic id="i-x" />
        </button>
      </div>
      <div className="sts-top num">
        <div className="sts-card">
          <div className="sts-tx">
            <span className="sts-k">Safe to spend</span>
            <span className="sts-big">
              <Amt ngn={<Big naira text={koboText(safe.safeKobo)} />} usdc={<><Big text={unitsText(safeUnitsOf(spendUnits, safe, rate) ?? ZERO)} /><span className="cur-u">USDC</span></>} />
            </span>
            <span className="sts-sub">
              <Amt swap ngn={<N kobo={safe.safeKobo} />} usdc={<>{unitsText(safeUnitsOf(spendUnits, safe, rate) ?? ZERO)} USDC</>} /> at <R rate={rate} />, CBN {shortDay(rateDay)}
            </span>
          </div>
          <div className="sts-ring" role="img" aria-label={`${share}% of your Spend pot is free to spend`}>
            <svg viewBox="0 0 60 60">
              <circle cx="30" cy="30" r="24" className="rg-bg" />
              <circle cx="30" cy="30" r="24" className="rg-fg" style={{ strokeDasharray: `${((share / 100) * C).toFixed(1)} ${C.toFixed(1)}` }} />
            </svg>
            <span>
              <b>{share}%</b>free
            </span>
          </div>
        </div>
      </div>
      <div className="sts-rcpt num">
        <div className="sts-row sts-pot">
          <span className="sts-ic t-ink" aria-hidden="true">
            <Ic id="i-wallet" />
          </span>
          <span className="sts-lt">
            <b>Spend pot</b>
            <small>{unitsText(spendUnits)} USDC</small>
          </span>
          <span className="sts-v">{both(safe.spendKobo, rc?.pot)}</span>
        </div>
        <div className="sts-label">Held back</div>
        {row("/money#spending", "i-home", "t-brown", "Bills", "This month's share", 0)}
        {safe.subsKobo > ZERO && row("/money#spending", "i-repeat", "t-green", "Subscriptions", "This month's share", 1)}
        {safe.goalGapKobo > ZERO && row("/money#savings", "i-goal", "t-green", "Your goals", `${unitsText(safe.goalGapUnits)} USDC still to save this month`, 2)}
        {safe.taxGapKobo > ZERO && row("/tax", "i-tax", "t-brown", "Tax", "What the Tax pot does not cover", 3)}
        <div className="sts-row sts-total">
          <span className="sts-lt">
            <b>Safe to spend</b>
          </span>
          <span className="sts-v">{both(safe.safeKobo, rc?.safe)}</span>
        </div>
      </div>
      <p className="note sts-note">
        Held back money stays in your Spend pot. Nothing is moved; it is just not counted as spendable. Naira at <R rate={rate} /> per USD, CBN official rate, {shortDay(rateDay)}.{" "}
        {rc && (rc.moved || !rc.foots) && safe.heldKobo <= safe.spendKobo && <Amt ngn={null} usdc={<>{rc.moved ? "In USDC each amount is rounded to the cent on its own, and a row here may take a cent more or less so the rows add up, so it can differ by that cent from the same amount elsewhere on the page. " : "In USDC each amount is rounded to the cent on its own, so the rows can differ from the total by a cent. "}</>} />}
        {taxAsOf ? `Tax is your estimate of ${shortDay(lagosToday(new Date(taxAsOf)))}, an estimate, not tax advice.` : "Tax is an estimate, not tax advice."}
      </p>
      <div className="bgroup">
        <button className="btn btn-ink btn-sm sl" type="button" onClick={onClose}>
          Done
        </button>
      </div>
    </>
  );
}
