"use client";

// Money > Savings (design/site/money.html savings(), goalsBar(), splitHTML()): up to three goals sharing the Goal pot,
// the goal's progress and monthly need, Move to Spend, the split editor (moved here from Profile) and what was added.
// Goals are Flexible only (Joshua, 28 Nov): Locked waits until the split contract can enforce it.

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Ic, Wavy } from "@/components/design/parts";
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
      <Ic id="i-unlock" />
      Flexible
    </span>
  );
  const moveBtn = (
    <button className="btn btn-ghost btn-sm sl" type="button" onClick={x.onMove} disabled={x.goalPotUnits <= ZERO}>
      <Ic id="i-cashout" />
      Move to Spend
    </button>
  );
  const name = g && (
    <span className="mo-goal-name">
      <span className="goal-ic">
        <Ic id={/laptop/i.test(g.name) ? "i-laptop" : "i-goal"} />
      </span>
      {g.name}
      {chip}
    </span>
  );

  const hero = !g ? (
    <section className="iv-hero-wrap" aria-label="Summary">
    <div className="iv-hero mo-hero goal" id="hero">
      <span className="iv-k">Savings goal</span>
      <span className="iv-big iv-na">No goal yet</span>
      <span className="iv-sub">{bpsText(x.goalBps)}% of every payment goes to your Goal pot. Give it something to aim for and Caracal shows how much to put aside each month.</span>
      <div className="mo-acts">
        <button className="btn btn-on btn-sm sl" type="button" onClick={() => x.onGoal(false)}>
          <Ic id="i-goal" />
          Set a goal
        </button>
        {x.goalPotUnits > ZERO && moveBtn}
      </div>
    </div>
    </section>
  ) : reached ? (
    <section className="iv-hero-wrap" aria-label="Summary">
    <div className="iv-hero mo-hero goal" id="hero">
      {name}
      <span className="iv-big num" style={{ marginTop: 10 }}>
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
      <span className="iv-sub num">Goal reached. {r ? <Amt swap ngn={<>About <N kobo={kobo(tot, r)} /> at the latest CBN rate</>} usdc={<>{unitsText(tot)} USDC in your Goal pot</>} /> : <>{unitsText(tot)} USDC in your Goal pot</>}</span>
      <Wavy p={1} />
      <p className="mo-reached">
        <Ic id="i-check" />
        <span>New payments keep adding to your Goal pot until you set a new goal.</span>
      </p>
      <div className="mo-acts">
        <button className="btn btn-on btn-sm sl" type="button" onClick={() => x.onGoal(false)}>
          <Ic id="i-goal" />
          Set a new goal
        </button>
        {moveBtn}
      </div>
    </div>
    </section>
  ) : (
    <section className="iv-hero-wrap" aria-label="Summary">
    <div className="iv-hero mo-hero goal" id="hero">
      {name}
      <span className="iv-big num" style={{ marginTop: 10 }}>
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
      <span className="iv-sub num">
        {r ? <Amt swap ngn={<N kobo={kobo(tot, r)} />} usdc={<U units={tot} />} /> : <U units={tot} />} saved, {Math.round(pct)}% of the way
      </span>
      <Wavy p={pct / 100} />
      <span className="iv-row">
        <span className="iv-stat">
          {/* A goal whose date has passed needs the whole of what is left now, so it says so rather than "until" a past month (adversary d22). */}
          {both(quota, "a month", "USDC a month")} {g.by < x.today ? `now: its date, ${longDay(g.by)}, has passed` : `until ${longDay(g.by).replace(/^\d+ /, "")}`}
        </span>
        <span className="iv-stat">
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
        <button className="btn btn-on btn-sm sl" type="button" onClick={() => x.onGoal(false)}>
          <Ic id="i-pen" />
          Edit goal
        </button>
        {moveBtn}
      </div>
    </div>
    </section>
  );

  const bar =
    goals.length < 1 ? null : (
      <div className="gl-bar" role="tablist" aria-label="Your goals">
        {goals.map((gg, i) => {
          const p = Math.min(100, Number((goalSaved(gg, x.goalPotUnits) * BigInt(100)) / gg.target));
          return (
            <button key={gg.id} type="button" className="gl-tab sl" role="tab" aria-selected={i === x.plans.gi} onClick={() => x.onPickGoal(i)}>
              <span className="gl-n">{gg.name}</span>
              <span className="gl-p num">
                {p}%<i style={{ width: `${p}%` }} />
              </span>
            </button>
          );
        })}
        {goals.length < 3 && (
          <button type="button" className="gl-add sl" onClick={() => x.onGoal(true)}>
            <Ic id="i-plus" />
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
              <div className="li mo-li">
                <span className="lic t-green">
                  <Ic id="i-plus" />
                </span>
                <span className="lt">
                  <b>From {payerInitials(a.from) && `${a.from.slice(0, 4)}…${a.from.slice(-4)}`}</b>
                  <span>
                    {shortDay(a.date)}, {Math.round(of * share) / 100}% of the payment
                  </span>
                </span>
                <span className="mo-end">
                  <b className="num pos">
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
/** Set once the slider opened by /money#split has been scrolled to, so a later render (a drag) never scrolls again. */
let scrolledToSplit = false;
/**
 * The slider is drawn in several places as Money's state moves (under the loader, under a failure or damaged-plans message,
 * in the Savings tab), and each is a new component to React. Every slider records its open state and unsaved numbers here
 * after every change, and every new one starts from the record, so whichever slider is on screen keeps what the person set
 * (adversary v5, v6, v10, v13). The record is cleared only when the person leaves the Savings tab (forgetSplitDraft, called
 * by Money's tab switch), where the spec resets the slider (adversary v7); a page load starts without one.
 */
let handover: { from: { tax: number; goal: number }; open: boolean; cur: { tax: number; goal: number } } | null = null;
const handOver = (h: typeof handover) => {
  handover = h;
};
/** Money's tab switch calls this when the person leaves the Savings tab: the slider is then reset, as on main. */
export const forgetSplitDraft = () => handOver(null);

export function SplitEditor({ taxBps, goalBps, whileLoading = false }: { taxBps: number; goalBps: number; whileLoading?: boolean }) {
  // Kept in basis points, as the contract keeps it, so a split like 12.5% is shown and handed over as it is (adversary d1).
  const saved = { tax: taxBps, goal: goalBps };
  // Taken whatever split it was made on: the chain's split and the payments can arrive in one render, so the loader's
  // slider never drew the new split (adversary v10); `base` below then moves an untouched slider to it.
  const got = handover;
  // Opened from the split page's Change your split (/money#split): the slider is shown open and scrolled to.
  // The link opens it once per page load: a browser that refuses replaceState keeps #split, and a later Savings slider
  // must not open again by itself (adversary v11).
  const [open, setOpen] = useState(() => (typeof window !== "undefined" && !scrolledToSplit && window.location.hash === "#split") || (got?.open ?? false));
  const [cur, setCur] = useState(got?.cur ?? saved);
  // Scrolled to once: the link's #split then becomes the tab's own #savings, so later renders (a drag) never scroll.
  const here = (el: HTMLElement | null) => {
    // A slider going away leaves its record for the one that replaces it (cleared only on leaving the tab, above).
    if (!el) return;
    // Run after every change is drawn: the record is where this slider is now.
    handOver({ from: saved, open, cur });
    if (scrolledToSplit || window.location.hash !== "#split") return;
    scrolledToSplit = true;
    try {
      history.replaceState(null, "", "#savings");
    } catch {
      // A browser that refuses (a sandboxed frame, a rate limit) keeps #split; the flag above still scrolls only once.
    }
    el.scrollIntoView({ block: "start" });
  };
  const [drag, setDrag] = useState<"tax" | "goal" | null>(null);
  // The saved split the slider's numbers were set from. When the chain's split changes under a slider that stays on the
  // page (Try again keeps it), an untouched slider follows the new split; numbers the person set stay theirs (adversary v9).
  const [base, setBase] = useState(got?.from ?? saved);
  if (base.tax !== saved.tax || base.goal !== saved.goal) {
    setBase(saved);
    if (cur.tax === base.tax && cur.goal === base.goal) setCur(saved);
  }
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
  const T = cur.tax / 10_000;
  const G = cur.goal / 10_000;
  const U = "(100% - 28px)";
  // Drag on the bar moves the nearer handle (the design's pointer handling); the sliders below stay for the keyboard and screen readers.
  const bpsAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, us: r.width - 28 };
  };
  const dragTo = (k: "tax" | "goal", e: React.PointerEvent<HTMLDivElement>) => {
    const { x, us } = bpsAt(e);
    if (us <= 0) return;
    if (k === "tax") setTax(Math.round(Math.max(0, Math.min(max.tax * 100, ((x - 7) / us) * 10_000)) / 100) * 100);
    else setGoal(Math.round(Math.max(0, Math.min(max.goal * 100, ((x - 21) / us) * 10_000 - cur.tax)) / 100) * 100);
  };
  return (
    <section ref={here} className={`mo-split li-acc ${open ? "open" : ""}`} aria-labelledby="split-h" id="split">
      <button className="li sl" type="button" aria-expanded={open} aria-controls="split-body" id="split-btn" onClick={() => setOpen(!open)}>
        <span className="lic t-green">
          <Ic id="i-pie" />
        </span>
        <span className="lt">
          <b id="split-h">Your split</b>
          <span>
            Tax {pct(saved.tax)}, Goal {pct(saved.goal)}, Spend {pct(10_000 - saved.tax - saved.goal)} of each payment
          </span>
        </span>
        <Ic id="i-chev" cls="i-sm chev chev-down" />
      </button>
      <div className="acc-body" id="split-body" inert={!open}>
        <div className="acc-in">
          <p className="sp-sub">Drag the first handle to set Tax (up to 30%) and the second for your goal (up to 50%). Spend gets the rest. Money already in your pots stays where it is.</p>
          <div
            className={`sp-bar ready ${drag ? "dragging" : ""}`}
            aria-hidden="true"
            onPointerDown={(e) => {
              const { x, us } = bpsAt(e);
              const k = Math.abs(x - (us * T + 7)) <= Math.abs(x - (us * (T + G) + 21)) ? "tax" : "goal";
              e.currentTarget.setPointerCapture?.(e.pointerId);
              // Pressing picks the nearer handle; only moving changes the split, so a tap never rounds a saved 12.5% to a whole percent.
              setDrag(k);
            }}
            onPointerMove={(e) => drag && dragTo(drag, e)}
            onPointerUp={() => setDrag(null)}
            onPointerCancel={() => setDrag(null)}
          >
            <span className={`seg s-tax ${cur.tax < 800 ? "tiny" : ""} ${cur.tax < 1 ? "gone" : ""}`} style={{ left: 0, width: `calc(${U} * ${T})` }}>
              <em>{pct(cur.tax)}</em>
            </span>
            <span className={`seg s-goal ${cur.goal < 800 ? "tiny" : ""} ${cur.goal < 1 ? "gone" : ""}`} style={{ left: `calc(${U} * ${T} + 14px)`, width: `calc(${U} * ${G})` }}>
              <em>{pct(cur.goal)}</em>
            </span>
            <span className={`seg s-spend ${sp < 800 ? "tiny" : ""} ${sp < 1 ? "gone" : ""}`} style={{ left: `calc(${U} * ${T + G} + 28px)`, width: `calc(${U} * ${sp / 10_000})` }}>
              <em>{pct(sp)}</em>
            </span>
            <span className={`hd hd-tax ${drag === "tax" ? "held" : ""}`} aria-hidden="true" style={{ left: `calc(${U} * ${T} + 7px - 2px)` }} />
            <span className={`hd hd-goal ${drag === "goal" ? "held" : ""}`} aria-hidden="true" style={{ left: `calc(${U} * ${T + G} + 21px - 2px)` }} />
          </div>
          <label>
            <span className="sr-only">Tax share</span>
            <input className="sr-only sl-tax" type="range" min={0} max={max.tax} step={0.5} value={cur.tax / 100} aria-label="Tax share" aria-valuetext={`Tax ${pct(cur.tax)}, ${u(cur.tax)} of 500 USDC`} onChange={(e) => setTax(fromRange(e.target.value))} />
          </label>
          <label>
            <span className="sr-only">Goal share</span>
            <input className="sr-only sl-goal" type="range" min={0} max={max.goal} step={0.5} value={cur.goal / 100} aria-label="Goal share" aria-valuetext={`Goal ${pct(cur.goal)}, ${u(cur.goal)} of 500 USDC`} onChange={(e) => setGoal(fromRange(e.target.value))} />
          </label>
          <dl className="sp-legend num">
            <div>
              <dt>
                <i className="d-tax" />
                Tax
              </dt>
              <dd>
                <b>{pct(cur.tax)}</b>
                <span>{u(cur.tax)}</span>
              </dd>
            </div>
            <div>
              <dt>
                <i className="d-goal" />
                Goal
              </dt>
              <dd>
                <b>{pct(cur.goal)}</b>
                <span>{u(cur.goal)}</span>
              </dd>
            </div>
            <div>
              <dt>
                <i className="d-spend" />
                Spend
              </dt>
              <dd>
                <b>{pct(sp)}</b>
                <span>{u(sp)}</span>
              </dd>
            </div>
          </dl>
          <p className="sp-note">Example: a 500.00 USDC payment. Tax is set aside for your tax estimate, which is not tax advice.</p>
          {changed && (
            <div className="sp-save open">
              <div>
                <div className="sp-btns">
                  <button className="btn btn-text sl" type="button" onClick={() => setCur(saved)}>
                    Reset
                  </button>
                  <a className="btn btn-green sl" href={splitChangeHref(bpsText(cur.tax), bpsText(cur.goal))}>
                    Save split
                  </a>
                </div>
                <p className="sp-fine">Saving asks for your passkey.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
