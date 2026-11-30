"use client";

// Money > Savings (design/site/money.html savings(), goalsBar(), splitHTML()): up to three goals sharing the Goal pot,
// the goal's progress and monthly need, Move to Spend, the split editor (moved here from Profile) and what was added.
// Goals are Flexible only (Joshua, 28 Nov): Locked waits until the split contract can enforce it.

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Amt } from "@/components/ui";
import { koboText, longDay, shortDay, unitsText } from "@/lib/money/format";
import { goalMonth, shareOf, type Goal } from "@/lib/money/math";
import { payerInitials, type Pay } from "@/lib/money/derive";
import type { Plans } from "@/lib/money/plans";
import { bpsText } from "@/lib/split/amounts";
import { splitChangeHref } from "@/lib/split/prefill";
import { Big, Msg, N, SecH, U, kobo } from "./parts";

const ZERO = BigInt(0);
const MAXS = { tax: 30, goal: 50 };

export type SavingsProps = {
  today: string;
  rate: string | null;
  plans: Plans;
  goalPotUnits: bigint;
  goalThisMonthUnits: bigint;
  /** The day this month's payments can be read from when that is after the month began (older ones are past the RPC's window), else null (adversary d12). */
  monthReadFrom: string | null;
  taxBps: number;
  goalBps: number;
  pays: Pay[];
  onGoal: (isNew: boolean) => void;
  onMove: () => void;
  onPickGoal: (i: number) => void;
};

/** A goal's money: its share of the Goal pot. */
export const goalSaved = (g: Goal, pot: bigint) => shareOf(pot, g.share);

export function SavingsTab(x: SavingsProps) {
  const { goals } = x.plans;
  const g = goals[x.plans.gi] ?? goals[0];
  const tot = g ? goalSaved(g, x.goalPotUnits) : ZERO;
  const reached = !!g && tot >= g.target;
  const pct = g ? Math.min(100, Number((tot * BigInt(100)) / g.target)) : 0;
  // The same figures Safe to spend uses: this month's arrivals counted once, and only while still in the pot.
  const gm = g ? goalMonth(g, x.goalPotUnits, x.goalThisMonthUnits, x.today) : null;
  const quota = gm?.quota ?? ZERO;
  const month = gm?.saved ?? ZERO;
  const short = gm?.short ?? ZERO;
  // With this month's earlier payments past what Caracal can read, it says what it saw since then, and "up to" what is left.
  const savedWord = x.monthReadFrom ? `saved since ${shortDay(x.monthReadFrom)}` : "saved this month";
  const upTo = x.monthReadFrom ? "up to " : "";
  const r = x.rate;
  const both = (units: bigint, after: string, afterU: string) =>
    r ? (
      <Amt
        ngn={
          <>
            <b className="num">
              <N kobo={kobo(units, r)} />
            </b>
            {after}
          </>
        }
        usdc={
          <>
            <b className="num">{unitsText(units)}</b>
            {afterU}
          </>
        }
      />
    ) : (
      <>
        <b className="num">{unitsText(units)}</b>
        {afterU}
      </>
    );
  const chip = (
    <span className="gm-chip">
      <Icon id="i-unlock" className="ic-sm" />
      Flexible
    </span>
  );
  const moveBtn = (
    <button className="btn btn-sm mo-ghost" type="button" onClick={x.onMove} disabled={x.goalPotUnits <= ZERO}>
      <Icon id="i-cashout" className="ic-sm" />
      Move to Spend
    </button>
  );
  const name = g && (
    <span className="mo-goal-name">
      <span className="goal-ic">
        <Icon id={/laptop/i.test(g.name) ? "i-laptop" : "i-goal"} className="ic-sm" />
      </span>
      {g.name}
      {chip}
    </span>
  );

  const hero = !g ? (
    <section className="mo-hero-goal mo-hero" aria-label="Summary">
      <span className="mo-k">Savings goal</span>
      <span className="mo-big mo-na">No goal yet</span>
      <span className="mo-sub">{bpsText(x.goalBps)}% of every payment goes to your Goal pot. Give it something to aim for and Caracal shows how much to put aside each month.</span>
      <div className="mo-acts">
        <button className="btn btn-sm mo-on" type="button" onClick={() => x.onGoal(false)}>
          <Icon id="i-goal" className="ic-sm" />
          Set a goal
        </button>
        {x.goalPotUnits > ZERO && moveBtn}
      </div>
    </section>
  ) : reached ? (
    <section className="mo-hero-goal mo-hero" aria-label="Summary">
      {name}
      <span className="mo-big num" style={{ marginTop: 10 }}>
        <Amt
          ngn={
            r ? (
              <>
                <Big naira text={koboText(kobo(tot, r))} />
                <small>saved</small>
              </>
            ) : (
              <>
                <Big text={unitsText(tot)} />
                <small>USDC saved</small>
              </>
            )
          }
          usdc={
            <>
              <Big text={unitsText(tot)} />
              <small>USDC saved</small>
            </>
          }
        />
      </span>
      <span className="mo-sub num">Goal reached. {r ? <Amt swap ngn={<>About <N kobo={kobo(tot, r)} /> at the latest CBN rate</>} usdc={<>{unitsText(tot)} USDC in your Goal pot</>} /> : <>{unitsText(tot)} USDC in your Goal pot</>}</span>
      <span className="mo-progress" aria-hidden="true">
        <i style={{ width: "100%" }} />
      </span>
      <p className="mo-reached">
        <Icon id="i-check" className="ic-sm" />
        <span>New payments keep adding to your Goal pot until you set a new goal.</span>
      </p>
      <div className="mo-acts">
        <button className="btn btn-sm mo-on" type="button" onClick={() => x.onGoal(false)}>
          <Icon id="i-goal" className="ic-sm" />
          Set a new goal
        </button>
        {moveBtn}
      </div>
    </section>
  ) : (
    <section className="mo-hero-goal mo-hero" aria-label="Summary">
      {name}
      <span className="mo-big num" style={{ marginTop: 10 }}>
        <Amt
          ngn={
            r ? (
              <>
                <Big naira text={koboText(kobo(tot, r))} />
                <small>
                  of <N kobo={kobo(g.target, r)} />
                </small>
              </>
            ) : (
              <>
                <Big text={unitsText(tot)} />
                <small>of {unitsText(g.target)} USDC</small>
              </>
            )
          }
          usdc={
            <>
              <Big text={unitsText(tot)} />
              <small>of {unitsText(g.target)} USDC</small>
            </>
          }
        />
      </span>
      <span className="mo-sub num">
        {r ? <Amt swap ngn={<N kobo={kobo(tot, r)} />} usdc={<U units={tot} />} /> : <U units={tot} />} saved, {Math.round(pct)}% of the way
      </span>
      <span className="mo-progress" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="mo-row">
        <span className="mo-stat">
          {/* A goal whose date has passed needs the whole of what is left now, so it says so rather than "until" a past month (adversary d22). */}
          {both(quota, "a month", "USDC a month")} {g.by < x.today ? `now: its date, ${longDay(g.by)}, has passed` : `until ${longDay(g.by).replace(/^\d+ /, "")}`}
        </span>
        <span className="mo-stat">
          {r ? (
            <Amt
              ngn={
                <>
                  <b className="num">
                    <N kobo={kobo(month, r)} />
                  </b>
                  {short > ZERO ? (
                    <>
                      {savedWord}, {upTo}
                      <N kobo={kobo(short, r)} /> to go
                    </>
                  ) : (
                    `${savedWord}, on track`
                  )}
                </>
              }
              usdc={
                <>
                  <b className="num">{unitsText(month)}</b>
                  {short > ZERO ? `USDC ${savedWord}, ${upTo}${unitsText(short)} USDC to go` : `USDC ${savedWord}, on track`}
                </>
              }
            />
          ) : (
            <>
              <b className="num">{unitsText(month)}</b>
              {short > ZERO ? `USDC ${savedWord}, ${upTo}${unitsText(short)} USDC to go` : `USDC ${savedWord}, on track`}
            </>
          )}
        </span>
      </span>
      <div className="mo-acts">
        <button className="btn btn-sm mo-on" type="button" onClick={() => x.onGoal(false)}>
          <Icon id="i-pen" className="ic-sm" />
          Edit goal
        </button>
        {moveBtn}
      </div>
    </section>
  );

  const bar =
    goals.length < 1 ? null : (
      <div className="gl-bar" role="tablist" aria-label="Your goals">
        {goals.map((gg, i) => {
          const p = Math.min(100, Number((goalSaved(gg, x.goalPotUnits) * BigInt(100)) / gg.target));
          return (
            <button key={gg.id} type="button" className="gl-tab" role="tab" aria-selected={i === x.plans.gi} onClick={() => x.onPickGoal(i)}>
              <span className="gl-n">{gg.name}</span>
              <span className="gl-pn num">{p}%</span>
              <span className="gl-p" aria-hidden="true">
                <i style={{ width: `${p}%` }} />
              </span>
            </button>
          );
        })}
        {goals.length < 3 && (
          <button type="button" className="gl-add" onClick={() => x.onGoal(true)}>
            <Icon id="i-plus" className="ic-sm" />
            <span>Add a goal</span>
          </button>
        )}
      </div>
    );

  const adds = x.pays.filter((p) => p.goalUnits > ZERO);
  const share = g?.share ?? 100;
  // With money in the pot but no payment listed (it came before the RPC's window, or by a move), say only what is so.
  const list = !adds.length ? (
    x.goalPotUnits > ZERO ? (
      <Msg icon="i-goal" h="No recent additions" p={`Your Goal pot holds ${unitsText(x.goalPotUnits)} USDC. None of the payments Caracal can read just now added to it.`} />
    ) : (
      <Msg icon="i-goal" h="Nothing saved yet" p="Your first payment puts its share in your Goal pot straight away." />
    )
  ) : (
    <section className="mo-sec" aria-labelledby="ad-h">
      <SecH id="ad-h" title="Added to your goal" count={adds.length} />
      <ul className="list">
        {adds.map((a) => {
          const u = shareOf(a.goalUnits, share);
          const of = a.units > ZERO ? Number((a.goalUnits * BigInt(10_000)) / a.units) / 100 : 0;
          return (
            <li key={a.id}>
              <div className="mo-li">
                <span className="mo-lic green">
                  <Icon id="i-plus" className="ic-sm" />
                </span>
                <span className="mo-lt">
                  <b>From {payerInitials(a.from) && `${a.from.slice(0, 4)}…${a.from.slice(-4)}`}</b>
                  <span>
                    {shortDay(a.date)}, {Math.round(of * share) / 100}% of the payment
                  </span>
                </span>
                <span className="mo-end">
                  <b className="num mo-pos">
                    +{a.kobo !== null && a.rate ? <Amt ngn={<N kobo={kobo(u, a.rate.rate)} />} usdc={unitsText(u)} /> : unitsText(u)}
                  </b>
                  <small className="num">{a.rate ? <Amt swap ngn={<N kobo={kobo(u, a.rate.rate)} />} usdc={<U units={u} />} /> : "USDC"}</small>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <>
      <div className="mo-col">
        {bar}
        {hero}
        <SplitEditor taxBps={x.taxBps} goalBps={x.goalBps} />
      </div>
      <div className="mo-col">{list}</div>
    </>
  );
}

/**
 * Your split, moved here from Profile: Tax up to 30%, Goal up to 50%, Spend the rest. Saving it is the split page's
 * passkey write (lib/split/actions changeSplit, guarded by write-guard.ts), opened with the new numbers filled in.
 */
function SplitEditor({ taxBps, goalBps }: { taxBps: number; goalBps: number }) {
  // Kept in basis points, as the contract keeps it, so a split like 12.5% is shown and handed over as it is (adversary d1).
  const saved = { tax: taxBps, goal: goalBps };
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(saved);
  const sp = 10_000 - cur.tax - cur.goal;
  const changed = cur.tax !== saved.tax || cur.goal !== saved.goal;
  const u = (bps: number) => `${((500 * bps) / 10_000).toFixed(2)} USDC`;
  const pct = (bps: number) => `${bpsText(bps)}%`;
  /** A slider's value (percent) to basis points. */
  const fromRange = (v: string) => Math.round(Number(v) * 100);
  // A saved split can be outside the sliders' usual ranges (/split takes any Tax and Goal up to 100% together), so
  // each slider reaches at least the saved value, and a move never takes Tax and Goal past 100% (adversary d15).
  const max = { tax: Math.max(MAXS.tax, saved.tax / 100), goal: Math.max(MAXS.goal, saved.goal / 100) };
  const setTax = (bps: number) => setCur({ ...cur, tax: Math.min(bps, 10_000 - cur.goal) });
  const setGoal = (bps: number) => setCur({ ...cur, goal: Math.min(bps, 10_000 - cur.tax) });
  return (
    <section className={`mo-split ${open ? "open" : ""}`} aria-labelledby="split-h" id="split">
      <button className="mo-li" type="button" aria-expanded={open} aria-controls="split-body" onClick={() => setOpen(!open)}>
        <span className="mo-lic green">
          <Icon id="i-pie" className="ic-sm" />
        </span>
        <span className="mo-lt">
          <b id="split-h">Your split</b>
          <span>
            Tax {pct(saved.tax)}, Goal {pct(saved.goal)}, Spend {pct(10_000 - saved.tax - saved.goal)} of each payment
          </span>
        </span>
        <Icon id="i-chev" className="ic-sm chev-down" />
      </button>
      {open && (
        <div className="card" id="split-body">
          <p className="small muted">Drag the first handle to set Tax (up to 30%) and the second for your goal (up to 50%). Spend gets the rest. Money already in your pots stays where it is.</p>
          <div className="sp-bar" aria-hidden="true">
            <span className="sp-seg sp-tax" style={{ flexGrow: cur.tax }}>
              {cur.tax >= 600 ? pct(cur.tax) : ""}
            </span>
            <span className="sp-seg sp-goal" style={{ flexGrow: cur.goal }}>
              {cur.goal >= 600 ? pct(cur.goal) : ""}
            </span>
            <span className="sp-seg sp-spend" style={{ flexGrow: sp }}>
              {pct(sp)}
            </span>
          </div>
          <label className="field">
            <span className="sr-only">Tax share</span>
            <input className="sp-range" type="range" min={0} max={max.tax} step={0.5} value={cur.tax / 100} aria-label="Tax share" aria-valuetext={`Tax ${pct(cur.tax)}, ${u(cur.tax)} of 500 USDC`} onChange={(e) => setTax(fromRange(e.target.value))} />
          </label>
          <label className="field">
            <span className="sr-only">Goal share</span>
            <input className="sp-range" type="range" min={0} max={max.goal} step={0.5} value={cur.goal / 100} aria-label="Goal share" aria-valuetext={`Goal ${pct(cur.goal)}, ${u(cur.goal)} of 500 USDC`} onChange={(e) => setGoal(fromRange(e.target.value))} />
          </label>
          <dl className="sp-legend num">
            <div>
              <dt>Tax</dt>
              <dd>
                <b>{pct(cur.tax)}</b>
                <span>{u(cur.tax)}</span>
              </dd>
            </div>
            <div>
              <dt>Goal</dt>
              <dd>
                <b>{pct(cur.goal)}</b>
                <span>{u(cur.goal)}</span>
              </dd>
            </div>
            <div>
              <dt>Spend</dt>
              <dd>
                <b>{pct(sp)}</b>
                <span>{u(sp)}</span>
              </dd>
            </div>
          </dl>
          <p className="small muted">Example: a 500.00 USDC payment. Tax is set aside for your tax estimate, which is not tax advice.</p>
          {changed && (
            <div className="flex flex-col gap-2">
              <div className="mo-btns">
                <button className="btn btn-text" type="button" onClick={() => setCur(saved)}>
                  Reset
                </button>
                <a className="btn btn-green" href={splitChangeHref(bpsText(cur.tax), bpsText(cur.goal))}>
                  Save split
                </a>
              </div>
              <p className="mo-fine right">Saving asks for your passkey.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
