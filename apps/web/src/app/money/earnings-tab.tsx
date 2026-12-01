"use client";

// Money > Earnings (design/site/money.html earnings()): what came in this year, month by month, who it comes from,
// and how long the money lasts if it stopped. Every figure is from the payments the split contract recorded.

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Ic } from "@/components/design/parts";
import { Amt } from "@/components/ui";
import { koboText, monthName, ordinal, shortDay, unitsText } from "@/lib/money/format";
import { regularMonthly, yearKobo, yearMonths, payerInitials, monthBack, monthKey, lagosDayOf, monthRead, readsWholeFrom, type Pay, type Payer } from "@/lib/money/derive";
import { billMonthly, divRound, subMonthlyKobo } from "@/lib/money/math";
import type { Kind, Plans } from "@/lib/money/plans";
import type { DayRate } from "@/lib/money/earnings";
import { Big, Chips, Msg, N, SecH, StackCard, U, kobo } from "./parts";

const TYPE: Record<Kind, [string, string]> = { regular: ["Regular", "Pays most months"], project: ["Project", "One-off work"], prize: ["Prize or bounty", "Hackathons, bounties, awards"] };
const ZERO = BigInt(0);
/** A month read as 0.00: a short pill (% of the chart) that still holds its own label. */
const ZERO_BAR = 16;

export type EarningsProps = {
  today: string;
  rate: DayRate | null;
  pays: Pay[];
  payers: Payer[];
  plans: Plans;
  /** null until the pots are read, or when they could not be */
  spendUnits: bigint | null;
  goalUnits: bigint | null;
  complete: boolean;
  coverageFrom: string;
  onPayment: (p: Pay) => void;
  onSource: (p: Payer) => void;
  onWatch: (act: "okd" | "end", p: Payer) => void;
};

/** A regular payer not heard from this month after its usual day, or not for two months. */
/** Why some of this year's payments have no naira value, each cause as the payment's own sheet words it (adversary d29, d34). */
function whyUnvalued(yk: { unvalued: number; unread: number; unclear: number }): string {
  const none = yk.unvalued - yk.unread - yk.unclear;
  const causes = [
    yk.unread > 0 ? "the CBN rate list could not be read" : "",
    yk.unclear > 0 ? "CBN's list has no single readable rate for the day that would value them" : "",
    none > 0 ? "CBN published no rate within 10 days before them" : "",
  ].filter((c) => c !== "");
  if (causes.length === 1) return `${causes[0]}.`;
  return `for some ${causes.slice(0, -1).join(", for some ")}, and for the rest ${causes[causes.length - 1]}.`;
}

function watchOf(payers: (Payer & { okd?: string })[], today: string): { p: Payer; stopped: boolean } | null {
  const now = monthKey(today);
  const prev = monthBack(today, 1);
  for (const p of payers) {
    // "It's on its way" or "Still a client" quiets the alert until next month.
    if (p.kind !== "regular" || p.ended || p.okd !== undefined) continue;
    const paidNow = (p.byMonth.get(now) ?? ZERO) > ZERO;
    const paidPrev = (p.byMonth.get(prev) ?? ZERO) > ZERO;
    if (!paidNow && !paidPrev && p.lastMonth !== null) return { p, stopped: true };
    if (!paidNow && Number(today.slice(8, 10)) > p.day) return { p, stopped: false };
  }
  return null;
}

export function EarningsTab(x: EarningsProps & { okd: (from: string) => string | undefined }) {
  const [open, setOpen] = useState<string | null>(null);
  const [runGoal, setRunGoal] = useState(false);
  const [whatIf, setWhatIf] = useState("");
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  const year = x.today.slice(0, 4);
  const months = yearMonths(x.pays, x.today);
  const yu = months.reduce((a, m) => a + m.units, ZERO);
  const yk = yearKobo(x.pays, x.today);
  const empty = x.pays.length === 0;
  // With nothing readable and a history that is not whole, only "nothing since the day Caracal can read from" is known
  // (adversary d20): earlier payments are past the RPC's window, and a year it cannot see is not "nothing".
  const blind = empty && !x.complete ? shortDay(lagosDayOf(x.coverageFrom)) : null;
  const reg = regularMonthly(x.payers);
  // Regular clients are known only from payments Caracal can read (about 7 days when the history is not whole), so the
  // figure names that day instead of passing a client it cannot see as none (adversary d14).
  const seenSince = x.complete ? "" : ` paid since ${shortDay(lagosDayOf(x.coverageFrom))}`;
  const rate = x.rate?.rate ?? null;
  const prizeMonth = (key: string) => x.payers.some((p) => p.kind === "prize" && (p.byMonth.get(key) ?? ZERO) > ZERO);
  const max = months.reduce((a, m) => (m.units > a ? m.units : a), ZERO);
  /** How much of a month the history holds, and what its bar says: a month read in part is named "since <day>", one not read at all "not read". */
  const readOf = (m: { key: string }) => monthRead(m.key, x.complete, x.coverageFrom);
  const barWords = (m: { key: string; units: bigint }, unit: string) => {
    const r = readOf(m);
    if (r === "none") return "not read";
    return `${unitsText(m.units)}${unit}${r === "part" ? ` since ${shortDay(lagosDayOf(x.coverageFrom))}` : ""}`;
  };

  const hero = (
    <section className="iv-hero-wrap" aria-label="Summary">
     <div className="iv-hero mo-hero" id="hero">
      <span className="iv-k">{blind ? `Earned since ${blind}` : `Earned in ${year}`}</span>
      <span className="iv-big num">
        <Amt
          ngn={
            yk.unvalued > 0 ? (
              <>
                <Big text={unitsText(yu)} />
                <small>USDC</small>
              </>
            ) : (
              <Big naira text={koboText(empty ? ZERO : yk.kobo)} />
            )
          }
          usdc={
            <>
              <Big text={unitsText(yu)} />
              <small>USDC</small>
            </>
          }
        />
      </span>
      <span className="iv-sub num">
        {empty ? (
          blind ? `Nothing since ${blind}` : "Nothing received yet"
        ) : (
          <Amt
            swap
            ngn={
              yk.unvalued > 0 ? (
                <>{unitsText(yu)} USDC, no naira total without every payment&apos;s CBN rate</>
              ) : (
                <>
                  About <N kobo={yk.kobo} /> at each payment&apos;s CBN rate
                </>
              )
            }
            usdc={<>{unitsText(yu)} USDC, each payment at its CBN rate</>}
          />
        )}
      </span>
      <span className="iv-row">
        <span className="iv-stat">
          {rate ? (
            <Amt
              ngn={
                <>
                  <b className="num">
                    <N kobo={kobo(reg, rate)} />
                  </b>
                  a month from regular clients{seenSince}
                </>
              }
              usdc={
                <>
                  <b className="num">{unitsText(reg)}</b>USDC a month from regular clients{seenSince}
                </>
              }
            />
          ) : (
            <>
              <b className="num">{unitsText(reg)}</b>USDC a month from regular clients{seenSince}
            </>
          )}
        </span>
      </span>
      {/* Why, as the payment's sheet says it: the list unread, a day it holds with no single rate, or no rate near the payment (adversary d29, d34). */}
      {yk.unvalued > 0 && (
        <p className="iv-sub">
          {yk.unvalued} of them could not be valued in naira:{" "}
          {whyUnvalued(yk)}
        </p>
      )}
      {!x.complete && <p className="iv-sub">Caracal can read payments from {shortDay(lagosDayOf(x.coverageFrom))} on. Earlier ones need a payment indexer.</p>}
     </div>
    </section>
  );

  const chart = empty ? (
    <section className="mo-card">
      {blind ? (
        <Msg icon="i-chart" h={`Nothing in since ${blind}`} p="Earlier payments cannot be read yet. New ones show up here month by month." />
      ) : (
        <Msg icon="i-chart" h="No money in yet" p="When someone pays into your split, the money lands in your pots and shows up here month by month." />
      )}
    </section>
  ) : (
    <section className="mo-card" aria-labelledby="ch-h">
      <div className="mo-card-h">
        <h2 id="ch-h">By month</h2>
        <span className="chip">{year}</span>
      </div>
      <div className="bars grow" role="img" aria-label={`USDC received per month in ${year}: ${months.map((m) => `${monthName(Number(m.key.slice(5)) - 1).slice(0, 3)} ${barWords(m, "")}${prizeMonth(m.key) ? " with a prize or bounty" : ""}`).join(", ")}`}>
        {months.map((m, i) => {
          const last = i === months.length - 1;
          // A month Caracal could not read draws no bar: its payments are unknown, not 0 (adversary d31).
          // Drawn heights follow what is known (adversary p3, p5): an unread month no bar, a month read as 0.00 a short pill that
          // still holds its name, and a month with money at least a little taller, then in proportion to the best month.
          const unread = readOf(m) === "none";
          const none = unread || m.units === ZERO;
          const h = unread ? 0 : none || max === ZERO ? ZERO_BAR : Math.max(18, Number((m.units * BigInt(100)) / max));
          const mo = monthName(Number(m.key.slice(5)) - 1).slice(0, 3);
          const prize = prizeMonth(m.key);
          // No tab stop per month: the chart's own label names every month's amount, and an unnamed stop inside an image says nothing (adversary p20)
          return (
            <div key={m.key} className={`bar-col ${last ? "" : "past-col"}`} style={{ "--h": `${h}%`, "--i": i } as React.CSSProperties} data-tip={last ? undefined : `${mo}: ${barWords(m, " USDC")}${prize ? ", with a prize or bounty" : ""}`}>
              <div className={`bar ${last ? "now" : "past"} ${prize ? "prize" : ""} ${none ? "zero" : ""} ${unread ? "off" : ""}`}>
                {!unread && (
                  <span className="bar-lbl">
                    <span className="l1">{mo.slice(0, 1)}</span>
                    <span className="l3">{mo}</span>
                  </span>
                )}
              </div>
              {unread && (
                <span className="bar-lbl bar-off">
                  <span className="l1">{mo.slice(0, 1)}</span>
                  <span className="l3">{mo}</span>
                </span>
              )}
              {last && (
                <>
                  <span className="bar-stem" aria-hidden="true" />
                  <span className="bar-tag num">
                    {/* An arrow only for money that arrived; a 0.00 month gets none (adversary p17) */}
                    {m.units > ZERO && (
                      <span className="disc disc-green">
                        <Ic id="i-ne" />
                      </span>
                    )}
                    {unitsText(m.units)}
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>
      {months.some((m) => prizeMonth(m.key)) && (
        <p className="mo-note mo-legend">
          <i className="lg-prize" aria-hidden="true" />A month with a prize or bounty
        </p>
      )}
      {/* The bars' tips show only on hover with a mouse, so every month's amount is also here, opened by a tap or a key (Codex design R2) */}
      <details className="mo-months">
        <summary>
          <span>Each month</span>
          <span className="mo-chev" aria-hidden="true">
            <Ic id="i-chev" />
          </span>
        </summary>
        <div className="mo-rcpt num" role="table" aria-label={`USDC received per month in ${year}`}>
          {months.map((m) => (
            <div key={m.key} className="rr" role="row">
              <span className="lt" role="cell">
                <b>{monthName(Number(m.key.slice(5)) - 1)}</b>
                {prizeMonth(m.key) && <span>With a prize or bounty</span>}
              </span>
              <span className="v" role="cell">
                {barWords(m, " USDC")}
              </span>
            </div>
          ))}
        </div>
      </details>
    </section>
  );

  // ---- the stack ----
  const nowK = monthKey(x.today);
  const prevK = monthBack(x.today, 1);
  const nowT = months[months.length - 1]?.units ?? ZERO;
  const prevT = x.pays.filter((p) => monthKey(p.date) === prevK).reduce((a, p) => a + p.units, ZERO);
  const ch = nowT - prevT;
  const pct = prevT > ZERO ? Number((ch * BigInt(100)) / prevT) : 0;
  // Said from the amounts, not the rounded percent: a first payment after an empty month is not "the same" (adversary d1).
  // Last month, and the year's average, are only stated when Caracal could read them whole (adversary d12): older
  // payments are past the RPC's window, and a month it cannot see is not "nothing".
  const readFrom = lagosDayOf(x.coverageFrom);
  const prevKnown = x.complete || readsWholeFrom(x.coverageFrom, `${prevK}-01`);
  const yearKnown = x.complete || readsWholeFrom(x.coverageFrom, `${year}-01-01`);
  // Everything that arrived since the day Caracal can read from, last month's part included (adversary d13).
  const sinceT = x.pays.filter((p) => p.date >= readFrom).reduce((a, p) => a + p.units, ZERO);
  const monthChange = !prevKnown
    ? sinceT === ZERO
      ? `nothing since ${shortDay(readFrom)}`
      : `${unitsText(sinceT)} USDC since ${shortDay(readFrom)}`
    : prevT === ZERO
      ? nowT === ZERO
        ? "nothing yet"
        : `up from nothing in ${monthName((Number(x.today.slice(5, 7)) + 10) % 12)}`
      : ch === ZERO
        ? "same as last month"
        : `${pct === 0 ? "under 1" : Math.abs(pct)}% ${ch < ZERO ? "down" : "up"}`;
  const nMonths = BigInt(Math.max(1, Number(x.today.slice(5, 7))));
  const avg = divRound(yu, nMonths); // half up, as every figure (adversary d37)
  const NOW = Number(x.today.slice(5, 7)) - 1;
  const PREV = (NOW + 11) % 12;
  const ds = x.payers
    .map((p) => ({ p, a: p.byMonth.get(prevK) ?? ZERO, b: p.byMonth.get(nowK) ?? ZERO }))
    .filter((d) => d.a !== d.b)
    .map((d) => ({ ...d, d: d.b - d.a }))
    .sort((p, q) => (p.d < q.d ? -1 : p.d > q.d ? 1 : 0));
  const who = (p: Payer) => `${p.from.slice(0, 4)}…${p.from.slice(-4)}`;
  const why = (d: (typeof ds)[number]) => (d.b === ZERO ? `${who(d.p)} paid nothing` : d.a === ZERO ? `${who(d.p)} paid this month` : `${who(d.p)} paid ${d.d < ZERO ? "less" : "more"}`);
  // Who changed against last month is said only when last month was read whole (adversary d16), as the headline is.
  const lead = !prevKnown ? "Earlier payments cannot be read yet" : ds.length ? why(ch < ZERO ? ds[0]! : ds[ds.length - 1]!) : `Same as ${monthName(PREV)}`;
  const signed = (v: bigint) => <span className={v < ZERO ? "neg" : "pos"}>{`${v < ZERO ? "−" : "+"}${unitsText(v < ZERO ? -v : v)}`}</span>;
  const watch = watchOf(
    x.payers.map((p) => ({ ...p, okd: x.okd(p.from) === nowK ? nowK : undefined })),
    x.today,
  );

  const need = rate ? x.plans.bills.reduce((a, b) => a + billMonthly(b), ZERO) + x.plans.subs.reduce((a, s) => a + (subMonthlyKobo(s, rate) ?? ZERO), ZERO) : null;
  const potsK = rate && x.spendUnits !== null ? kobo(x.spendUnits + (runGoal && x.goalUnits !== null ? x.goalUnits : ZERO), rate) : null;
  const noNeed = need !== null && need === ZERO;
  // Tenths and percents rounded half up, once, from exact kobo (adversary d3: they were truncated).
  const monthsLeftOf = need && potsK !== null && need > ZERO ? Number(divRound(potsK * BigInt(10), need)) / 10 : 0;
  const regs = x.payers.filter((p) => p.kind === "regular" && !p.ended);
  // The client picked may have been marked ended or changed kind since (here or in another tab): then nobody is picked.
  const stopped = regs.find((p) => p.from === whatIf);
  const left = regularMonthly(x.payers, stopped?.from);
  const coverTenths = need && rate && need > ZERO ? divRound(kobo(left, rate) * BigInt(10), need) : ZERO;
  // "Times" only when it really covers them all; short of that a percent, never rounded up to 100.
  const covers = need !== null && rate !== null && need > ZERO && kobo(left, rate) >= need;
  const coverPct = need && rate && need > ZERO ? Math.min(99, Number(divRound(kobo(left, rate) * BigInt(100), need))) : 0;
  const nReg = regs.length;
  const nOne = x.payers.filter((p) => p.kind !== "regular").length;

  const grp = (t: Kind) => {
    const xs = x.payers.filter((p) => p.kind === t);
    if (!xs.length) return null;
    return (
      <div key={t}>
        <h3 className="mo-grp-h">
          {TYPE[t][0]}
          {t === "regular" && <span>{unitsText(reg)} USDC a month</span>}
        </h3>
        <ul className="list">
          {xs.map((p) => {
            const lp = p.lastMonth ? Number(p.lastMonth.slice(5)) - 1 : 0;
            const sub = p.ended ? "Marked as ended" : t === "regular" ? `${unitsText(p.typical)} a month, by the ${ordinal(p.day)}` : t === "prize" ? monthName(lp) : `Last paid in ${monthName(lp)}`;
            const tag = p.ended ? "Ended" : watch?.p.from === p.from ? (watch.stopped ? "Stopped?" : "Late") : null;
            return (
              <li key={p.from}>
                <button className="li mo-li sl" type="button" onClick={() => x.onSource(p)}>
                  <span className={`lic ${t === "regular" ? "t-green who-ic" : t === "prize" ? "t-brown" : "t-ink who-ic"}`}>{t === "prize" ? <Ic id="i-trophy" /> : payerInitials(p.from)}</span>
                  <span className="lt">
                    <b className="addr">{p.from}</b>
                    <span>{sub}</span>
                  </span>
                  <span className="mo-end">
                    <b className="num">{unitsText(p.yearUnits)}</b>
                    {tag ? <span className="mo-soon loss">{tag}</span> : <small>{yearKnown ? `in ${year}` : `since ${shortDay(readFrom)}`}</small>}
                  </span>
                  <span className="mo-chev" aria-hidden="true">
                    <Ic id="i-chev" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const stack = empty ? null : (
    <div className="mo-stack">
      <StackCard
        id="changed"
        cls="ms-subs"
        shape="shp-clover"
        open={open}
        onToggle={toggle}
        icon="i-chart"
        name={`${monthName(NOW)}, ${monthChange}`}
        sub={lead}
        amt={
          <>
            {prevKnown ? (
              <>
                <span className={`ms-big ${ch < ZERO ? "neg" : ""}`}>{`${ch < ZERO ? "−" : "+"}${unitsText(ch < ZERO ? -ch : ch)}`}</span>
                <small>USDC vs {monthName(PREV).slice(0, 3)}</small>
              </>
            ) : (
              <>
                <span className="ms-big">{unitsText(sinceT)}</span>
                <small>USDC since {shortDay(readFrom)}</small>
              </>
            )}
          </>
        }
      >
        <ul className="list">
          {ds.map((d) => (
            <li key={d.p.from}>
              <div className="li mo-li">
                <span className={`lic ${d.p.kind === "prize" ? "t-brown" : d.p.kind === "regular" ? "t-green who-ic" : "t-ink who-ic"}`}>{d.p.kind === "prize" ? <Ic id="i-trophy" /> : payerInitials(d.p.from)}</span>
                <span className="lt">
                  <b className="addr">{d.p.from}</b>
                  <span>
                    {prevKnown ? `${monthName(PREV).slice(0, 3)} ${unitsText(d.a)}, ` : ""}
                    {monthName(NOW).slice(0, 3)} {unitsText(d.b)}
                  </span>
                </span>
                <span className="mo-end">
                  <b className="num">{prevKnown ? signed(d.d) : unitsText(d.b)}</b>
                </span>
              </div>
            </li>
          ))}
{yearKnown && (
          <li>
            <div className="li mo-li">
              <span className="lic t-mute">
                <Ic id="i-chart" />
              </span>
              <span className="lt">
                <b>Your average month</b>
                <span>
                  {unitsText(avg)} USDC so far in {year}
                </span>
              </span>
              <span className="mo-end">
                <b className="num">{signed(nowT - avg)}</b>
                <small>{nowT >= avg ? "above" : "below"}</small>
              </span>
            </div>
          </li>
          )}
        </ul>
        <p className="mo-note">
          {/* Both months are checked, and last month only when it can be read whole (adversary d21). */}
          {x.payers.some((p) => p.kind === "prize" && ((p.byMonth.get(prevK) ?? ZERO) > ZERO || (p.byMonth.get(nowK) ?? ZERO) > ZERO)) ? "" : prevKnown ? "No prize or bounty in either month. " : "No prize or bounty this month. "}Prizes and bounties are one-off, so a month with one looks higher than usual.
        </p>
      </StackCard>

      <StackCard
        id="sources"
        cls="ms-bills"
        shape="shp-cookie"
        open={open}
        onToggle={toggle}
        icon="i-people"
        name="Income sources"
        sub={watch ? `${watch.stopped ? "Stopped?" : "Late"} ${who(watch.p)}` : `${nReg} regular, ${nOne} one-off`}
        amt={
          <>
            <span className="ms-big">{unitsText(reg)}</span>
            <small>regular a month{x.complete ? "" : `, clients${seenSince}`}</small>
          </>
        }
      >
        {watch && (
          <div className="mo-alert" role="status">
            <span className="lic t-red">
              <Ic id={watch.stopped ? "i-alert" : "i-cal"} />
            </span>
            <div className="fx-tx">
              <b>{watch.stopped ? `${who(watch.p)} has not paid since ${monthName(Number((watch.p.lastMonth ?? nowK).slice(5)) - 1)}` : `${who(watch.p)} usually pays by the ${ordinal(watch.p.day)}`}</b>
              <span>
                {watch.stopped ? `Without them, your regular income is about ${unitsText(regularMonthly(x.payers, watch.p.from))} USDC a month, down from ${unitsText(reg)} USDC.` : "Nothing has arrived from them this month yet."}
              </span>
              <div className="fx-acts">
                <button className="btn btn-sm btn-outline sl" type="button" onClick={() => x.onWatch("okd", watch.p)}>
                  {watch.stopped ? "Still a client" : "It's on its way"}
                </button>
                <button className="btn btn-green btn-sm sl" type="button" onClick={() => x.onWatch("end", watch.p)}>
                  {watch.stopped ? "Mark as ended" : "They've stopped"}
                </button>
              </div>
            </div>
          </div>
        )}
        {grp("regular")}
        {grp("project")}
        {grp("prize")}
        <p className="mo-note">Tap any of them to change what kind of income it is. Regular means you can count on it most months.</p>
      </StackCard>

      <StackCard
        id="runway"
        cls="ms-outs"
        shape="shp-sunny"
        open={open}
        onToggle={toggle}
        icon="i-wallet"
        name="If income stopped"
        sub={noNeed ? "No bills or subscriptions to cover yet" : need !== null && potsK !== null ? `About ${monthsLeftOf.toFixed(1)} months of bills` : "Needs your pots and today's CBN rate"}
        amt={
          noNeed ? (
            <small>No bills yet</small>
          ) : need === null || potsK === null ? (
            // No rate or no pots: no length of time is known, so none is shown (adversary d11).
            <small>Not known</small>
          ) : (
            <>
              <span className="ms-big">{monthsLeftOf.toFixed(1)}</span>
              <small>months</small>
            </>
          )
        }
      >
        {noNeed ? (
          <p className="mo-note">Add your bills and subscriptions in Spending, and Caracal shows how long your Spend pot would cover them if income stopped.</p>
        ) : need !== null && potsK !== null && rate ? (
          <>
            <div className="mo-rcpt num" role="table" aria-label="How long your money lasts">
              <div className="rr" role="row">
                <span className="lt" role="cell">
                  <b>Spend pot{runGoal ? " and goal" : ""}</b>
                </span>
                <span className="v" role="cell">
                  <N kobo={potsK} />
                </span>
              </div>
              <div className="rr" role="row">
                <span className="lt" role="cell">
                  <b>Bills and subscriptions</b>
                  <span>Each month</span>
                </span>
                <span className="v" role="cell">
                  <N kobo={need} />
                </span>
              </div>
              <div className="rr rt" role="row">
                <span className="lt" role="cell">
                  <b>Lasts about</b>
                </span>
                <span className="v" role="cell">
                  {monthsLeftOf.toFixed(1)} months
                </span>
              </div>
            </div>
            <div className="ms-q">
              <span>Count your goal savings too</span>
              <Chips label="Count your goal savings" value={runGoal ? "yes" : "no"} options={[["no", "No"], ["yes", "Yes"]]} onChange={(v) => setRunGoal(v === "yes")} />
            </div>
            <h3 className="mo-grp-h">What if a regular client stopped?</h3>
            <Chips label="Which client stops" value={stopped ? whatIf : ""} options={[["", "Neither"], ...regs.map((p): [string, string] => [p.from, who(p)])]} onChange={setWhatIf} />
            <p className="ms-answer num">
              {x.complete ? "" : `Counting only clients${seenSince}: `}
              {stopped ? `${x.complete ? "Without" : "without"} ${who(stopped)}, your regular income is about ` : `${x.complete ? "Your" : "your"} regular income is about `}
              <b>{unitsText(left)} USDC</b> a month. {covers ? `That covers your bills and subscriptions ${(Number(coverTenths) / 10).toFixed(1)} times.` : `That covers ${coverPct}% of your bills and subscriptions.`}
            </p>
            <p className="mo-note">Leaves out tax you still owe. Caracal only sees money that comes to this wallet.</p>
          </>
        ) : (
          <p className="mo-note">This needs your pots and today&apos;s CBN rate, and one of them could not be read just now.</p>
        )}
      </StackCard>
    </div>
  );

  const latest = x.pays.slice(0, 5);
  const pays = empty ? null : (
    <section className="mo-sec" aria-labelledby="py-h">
      <SecH id="py-h" title="Latest payments" />
      <ul className="list">
        {latest.map((p, k) => (
          <li key={p.id}>
            <button className="li mo-li sl" type="button" onClick={() => x.onPayment(p)}>
              <span className={`lic ${["shp-cookie", "shp-clover", "shp-sunny", "shp-flower"][k % 4]} c-green who-ic`}>{payerInitials(p.from)}</span>
              <span className="lt">
                <b>{p.invoiceRef}</b>
                <span>{shortDay(p.date)}</span>
              </span>
              <span className="mo-end">
                <b className="num pos">
                  +{p.kobo !== null ? <Amt ngn={<N kobo={p.kobo} />} usdc={unitsText(p.units)} /> : unitsText(p.units)}
                </b>
                <small className="num">{p.kobo !== null ? <Amt swap ngn={<N kobo={p.kobo} />} usdc={<U units={p.units} />} /> : "USDC"}</small>
              </span>
              <span className="mo-chev" aria-hidden="true">
                <Ic id="i-chev" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <>
      <div className="mo-col">
        {hero}
        {chart}
      </div>
      <div className="mo-col">
        {stack}
        {pays}
      </div>
    </>
  );
}
