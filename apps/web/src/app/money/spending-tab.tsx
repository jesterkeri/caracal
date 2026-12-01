"use client";

// Money > Spending (design/site/money.html spending()): Safe to spend, how it is worked out, and the bills and
// subscriptions it holds back for. Bills and subscriptions are the person's own notes, kept in this browser; nothing
// here pays them or moves money. "Cash out to naira" opens /cashout (merged from main), where the passkey pays the
// anchor. Left out: the "Cashed out" card and its stat, which need a cash-out history Caracal does not keep yet.

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Ic } from "@/components/design/parts";
import { Amt } from "@/components/ui";
import { koboText, noRateText, shortDay, unitsText } from "@/lib/money/format";
import { EVERY_MONTHS, HELD_KEEP, billMonthly, daysBetween, heldRowsUnits, monthlyOf, receiptUnits, safeUnitsOf, koboToUnits, nextDue, subMonthlyKobo, type SafeResult } from "@/lib/money/math";
import type { DayRate } from "@/lib/money/earnings";
import type { Plans, TaxSeen } from "@/lib/money/plans";
import { Big, FoldBody, FoldHead, Msg, N, R, StackCard } from "./parts";
import { lagosToday } from "@/lib/money/derive";

/** What bills and subscriptions hold back: their monthly share, never more than the Spend pot holds (adversary d14). */
const billsHeld = (s: SafeResult): bigint => {
  const need = s.billsKobo + s.subsKobo;
  const pot = s.spendKobo > BigInt(0) ? s.spendKobo : BigInt(0);
  return need < pot ? need : pot;
};

const ZERO = BigInt(0);

export type SpendingProps = {
  today: string;
  rate: DayRate | null;
  /** The day CBN's list holds with no single readable rate, when that is why `rate` is null. */
  rateUnclear?: string;
  plans: Plans;
  /** null when the Spend pot is not read yet or could not be */
  spendUnits: bigint | null;
  safe: SafeResult | null;
  taxSeen: TaxSeen | null;
  /** Why Safe to spend is not shown yet (no current tax estimate), or null. */
  taxWait?: string | null;
  /** True when no estimate can stand at all (USDC in the split that is not a recorded payment): no link to make one. */
  taxOnHold?: boolean;
  onBill: (id: string | null) => void;
  onSub: (id: string | null) => void;
};

const soon = (d: number) => (d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);
const Soon = (d: number) => (d === 0 ? "Today" : d === 1 ? "Tomorrow" : `In ${d} days`);

/** Kobo shown in naira, or in USDC at the rate when the person shows amounts in USDC. `units` gives the exact USDC
 * where it is known (the pot, Safe to spend), so the table never shows a cent off from converting kobo back (adversary d7). */
function Both({ k, rate, units: exact }: { k: bigint; rate: string; units?: bigint | null }) {
  const units = exact ?? koboUnits(k, rate);
  return <Amt ngn={<N kobo={k} />} usdc={<>{units === null ? "" : `${unitsText(units)} USDC`}</>} />;
}

const koboUnits = koboToUnits;

export function SpendingTab(x: SpendingProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [fold, setFold] = useState(false);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  const r = x.rate;
  const { bills, subs } = x.plans;
  const billDue = (b: (typeof bills)[number]) => nextDue(x.today, b.due, EVERY_MONTHS[b.every]);
  const subDue = (s: (typeof subs)[number]) => nextDue(x.today, s.renew, s.every === "year" ? 12 : 1);
  const billsSorted = bills.slice().sort((a, b) => billDue(a).localeCompare(billDue(b)));
  const subsSorted = subs.slice().sort((a, b) => subDue(a).localeCompare(subDue(b)));
  const empty = x.spendUnits !== null && x.spendUnits === ZERO;

  const s = x.safe;
  // In USDC every figure of the receipt is to the cent and they add up: Spend pot less the held-back rows is Safe to spend (adversary p11).
  // Subscriptions and goals keep their own cents, as their lines show them in USDC; the cent that makes it add up goes to bills or tax.
  const rc = r && s && x.spendUnits !== null ? receiptUnits(x.spendUnits, s, heldRowsUnits(s, subs, r.rate), r.rate, HELD_KEEP) : null;
  // The rows the receipt shows, so its footnote speaks only of those.
  const taxRowShown = !!s && s.taxGapKobo > ZERO && !!x.taxSeen;
  // What brought Safe to spend to nothing, named from the held-back rows that are not zero.
  const used = s
    ? [s.billsKobo > ZERO && "bills", s.subsKobo > ZERO && "subscriptions", s.goalGapKobo > ZERO && "your goal's monthly saving", s.taxGapKobo > ZERO && "tax not yet in the Tax pot"].filter((v): v is string => !!v)
    : [];
  // Named only from what is held back; with nothing held back, the pot itself is under a kobo (adversary u3).
  const whyZero =
    s && s.safeKobo === ZERO && !empty
      ? used.length > 0
        ? `Nothing is safe to spend because ${used.join(", ").replace(/, ([^,]*)$/, " and $1")} use up your Spend pot.`
        : "Nothing is safe to spend: your Spend pot holds less than one kobo."
      : null;

  const hero =
    x.spendUnits === null || !r || !s ? (
      <section className="iv-hero-wrap" aria-label="Summary">
      <div className="iv-hero mo-hero spend" id="hero">
        <span className="iv-k">Safe to spend</span>
        <span className="iv-big iv-na">{x.spendUnits !== null && r && x.taxWait ? (x.taxOnHold ? "On hold" : "Needs a tax estimate") : "Not loaded"}</span>
        <span className="iv-sub">{x.spendUnits === null ? "Your balances could not be read just now." : !r ? noRateText(x.rateUnclear) : (x.taxWait ?? "")}</span>
        {/* Cash out never waits on Safe to spend: /cashout reads its own balance (adversary d27). */}
        <div className="mo-acts">
          {x.spendUnits !== null && r && x.taxWait && !x.taxOnHold && (
            <a className="btn btn-outline btn-sm sl" href="/tax">
              Estimate your tax
            </a>
          )}
          <a className="btn btn-on btn-sm sl" href="/cashout">
            <Ic id="i-cashout" />
            Cash out to naira
          </a>
        </div>
      </div>
      </section>
    ) : (
      <section className="iv-hero-wrap" aria-label="Summary">
      <div className="iv-hero mo-hero spend" id="hero">
        <span className="iv-k">Safe to spend</span>
        <span className="iv-big num">
          <Amt
            ngn={<Big naira text={koboText(s.safeKobo)} />}
            usdc={
              <>
                <Big text={unitsText(safeUnitsOf(x.spendUnits, s, r.rate) ?? ZERO)} />
                <small>USDC</small>
              </>
            }
          />
        </span>
        <span className="iv-sub num">
          {empty ? (
            "Your Spend pot is empty right now"
          ) : (
            <Amt
              swap
              ngn={
                <>
                  <N kobo={s.safeKobo} /> of the <N kobo={s.spendKobo} /> in your Spend pot
                </>
              }
              usdc={
                <>
                  {unitsText(safeUnitsOf(x.spendUnits, s, r.rate) ?? ZERO)} USDC of the {unitsText(x.spendUnits)} USDC in your Spend pot
                </>
              }
            />
          )}
        </span>
        {whyZero && <span className="iv-sub">{whyZero}</span>}
        <span className="iv-row">
          <span className="iv-stat">
            <b className="num">
              {/* In USDC, the receipt's own Bills and Subscriptions rows (or all of the pot), so the two never differ by a cent (adversary p12) */}
              <Both k={billsHeld(s)} rate={r.rate} units={rc ? (billsHeld(s) < s.billsKobo + s.subsKobo ? rc.pot : rc.rows[0]! + rc.rows[1]!) : undefined} />
            </b>
            {s.billsKobo + s.subsKobo > billsHeld(s) ? "held back for bills and subscriptions, all of your Spend pot" : "held back for bills and subscriptions"}
          </span>
        </span>
        <div className="mo-acts">
          <a className="btn btn-on btn-sm sl" href="/cashout">
            <Ic id="i-cashout" />
            Cash out to naira
          </a>
          <button className="btn btn-ghost btn-sm sl" type="button" onClick={() => x.onBill(null)}>
            <Ic id="i-plus" />
            Add bill
          </button>
        </div>
      </div>
      </section>
    );

  const calc =
    r && s && x.spendUnits !== null ? (
      <section className="mo-sec mo-fold" data-open={fold} aria-labelledby="ca-h">
        <FoldHead controls="ca-body" open={fold} onToggle={() => setFold(!fold)}>
          <span className="lt">
            <b id="ca-h">How it&apos;s worked out</b>
            <span className="num">
              <N kobo={s.spendKobo} /> minus <N kobo={s.spendKobo - s.safeKobo} /> held back
            </span>
          </span>
          <span className="mo-chev fold-chev" aria-hidden="true">
            <Ic id="i-chev" />
          </span>
        </FoldHead>
        <FoldBody id="ca-body" open={fold}>
          <div>
          <div className="mo-rcpt num" role="table" aria-label="How Safe to spend is worked out">
            <div className="rr" role="row">
              <span className="lt" role="cell">
                <b>Spend pot</b>
                <span>
                  {unitsText(x.spendUnits)} USDC at <R rate={r.rate} />
                </span>
              </span>
              <span className="v" role="cell">
                <Both k={s.spendKobo} rate={r.rate} units={rc?.pot ?? x.spendUnits} />
              </span>
            </div>
            <div className="rh" role="row">
              <span role="cell">Held back</span>
            </div>
            <div className="rr" role="row">
              <span className="lt" role="cell">
                <b>Bills</b>
                <span>This month&apos;s share of {bills.length}</span>
              </span>
              <span className="v" role="cell">
                −<Both k={s.billsKobo} rate={r.rate} units={rc?.rows[0]} />
              </span>
            </div>
            {subs.length > 0 && (
              <div className="rr" role="row">
                <span className="lt" role="cell">
                  <b>Subscriptions</b>
                  <span>{subsLine(subs)}</span>
                </span>
                <span className="v" role="cell">
                  −<Both k={s.subsKobo} rate={r.rate} units={rc?.rows[1] ?? subsUnits(subs, r.rate)} />
                </span>
              </div>
            )}
            {s.goalGapKobo > ZERO && (
              <div className="rr" role="row">
                <span className="lt" role="cell">
                  <b>Your goals</b>
                  <span>{unitsText(s.goalGapUnits)} USDC still to save this month</span>
                </span>
                <span className="v" role="cell">
                  −<Both k={s.goalGapKobo} rate={r.rate} units={rc?.rows[2] ?? s.goalGapUnits} />
                </span>
              </div>
            )}
            {s.taxGapKobo > ZERO && x.taxSeen && (
              <div className="rr" role="row">
                <span className="lt" role="cell">
                  <b>Tax</b>
                  <span>
                    Estimate <N kobo={x.taxSeen.totalKobo} />, pot <N kobo={s.taxPotKobo} />
                  </span>
                </span>
                <span className="v" role="cell">
                  −<Both k={s.taxGapKobo} rate={r.rate} units={rc?.rows[3]} />
                </span>
              </div>
            )}
            <div className="rr rt" role="row">
              <span className="lt" role="cell">
                <b>Safe to spend</b>
              </span>
              <span className="v" role="cell">
                <Both k={s.safeKobo} rate={r.rate} units={rc?.safe ?? safeUnitsOf(x.spendUnits, s, r.rate)} />
              </span>
            </div>
          </div>
          <p className="mo-note">
            Held back money stays in your Spend pot. Nothing is moved; it is just not counted as spendable. Naira at <R rate={r.rate} /> per USD, CBN official rate, {shortDay(r.day)}
            {r.day !== x.today ? " (the latest CBN published)" : ""}.{" "}
            {rc && (rc.moved || !rc.foots) && s.heldKobo <= s.spendKobo && <Amt ngn={null} usdc={<>{rc.moved ? "In USDC each amount is rounded to the cent on its own, and a row here may take a cent more or less so the rows add up, so it can differ by that cent from the same amount elsewhere on the page. " : "In USDC each amount is rounded to the cent on its own, so the rows can differ from the total by a cent. "}</>} />}
            {taxRowShown
              ? `Tax is your Tax page estimate of ${shortDay(lagosToday(new Date(x.taxSeen!.asOf)))}, an estimate, not tax advice.`
              : x.taxSeen
                ? `Your Tax pot already covers your Tax page estimate of ${shortDay(lagosToday(new Date(x.taxSeen.asOf)))}, so nothing is held back for tax. It is an estimate, not tax advice.`
                : "No tax estimate yet, so nothing is held back for tax. Open the Tax page to make one. Tax is an estimate, not tax advice."}
          </p>
          </div>
        </FoldBody>
      </section>
    ) : null;

  const nextBill = billsSorted[0];
  const nextSub = subsSorted[0];
  const monthlyBills = bills.reduce((a, b) => a + billMonthly(b), ZERO);
  let monthlySubs: bigint | null = ZERO;
  for (const sb of subs) {
    // A naira subscription needs no rate, so it is counted even when none could be read (adversary d7).
    const k = subMonthlyKobo(sb, r?.rate ?? "");
    monthlySubs = k === null || monthlySubs === null ? null : monthlySubs + k;
  }
  const bigK = (k: bigint | null, exact: bigint | null = null) =>
    k === null ? (
      <span className="ms-big">Not loaded</span>
    ) : (
      <>
        <span className="ms-big">{r ? <Amt ngn={<Big naira text={koboText(k)} />} usdc={<Big text={unitsText(exact ?? koboUnits(k, r.rate) ?? ZERO)} />} /> : <Big naira text={koboText(k)} />}</span>
        <small>a month</small>
      </>
    );

  const billList =
    bills.length > 0 ? (
      <ul className="list">
        {billsSorted.map((b, k) => (
          <li key={b.id}>
            <button className="li mo-li sl" type="button" onClick={() => x.onBill(b.id)}>
              <span className={`lic ${["t-brown", "t-ink", "t-green"][k % 3]}`}>
                <Ic id="i-home" />
              </span>
              <span className="lt">
                <b>{b.name}</b>
                <span>{b.every === "month" ? `Due ${shortDay(billDue(b))}` : `${b.every === "year" ? "Yearly" : "Every 3 months"}, due ${shortDay(billDue(b))}`}</span>
              </span>
              <span className="mo-end">
                <b className="num">{r ? <Both k={billMonthly(b)} rate={r.rate} /> : <N kobo={billMonthly(b)} />}</b>
                <small>a month</small>
              </span>
              <span className="mo-chev" aria-hidden="true">
                <Ic id="i-chev" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <p className="mo-note">No bills yet. Add your rent and regular bills so Safe to spend holds that money back.</p>
    );

  const subList =
    subs.length > 0 ? (
      <ul className="list">
        {subsSorted.map((sb) => {
          const d = daysBetween(x.today, subDue(sb));
          return (
            <li key={sb.id}>
              <button className="li mo-li sl" type="button" onClick={() => x.onSub(sb.id)}>
                <span className={`lic ${sb.cur === "usd" ? "t-green" : "t-brown"}`}>
                  <Ic id="i-repeat" />
                </span>
                <span className="lt">
                  <b>{sb.name}</b>
                  <span>
                    Renews {shortDay(subDue(sb))}
                    {sb.every === "year" ? ", yearly" : ""}
                  </span>
                </span>
                <span className="mo-end">
                  <b className="num">{sb.cur === "usd" ? `${unitsText(sb.amount)} USDC` : <N kobo={sb.amount} />}</b>
                  {d <= 7 ? <span className="mo-soon">{Soon(d)}</span> : <small>a {sb.every}</small>}
                </span>
                <span className="mo-chev" aria-hidden="true">
                  <Ic id="i-chev" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    ) : (
      <p className="mo-note">No subscriptions yet. Add the apps you pay for, in dollars or naira.</p>
    );

  const stack = (
    <div className="mo-stack">
      <StackCard
        id="bills"
        cls="ms-bills"
        shape="shp-cookie"
        open={open}
        onToggle={toggle}
        icon="i-home"
        name="Bills"
        sub={
          nextBill ? (
            <>
              <span className="ms-due">
                <Ic id="i-cal" />
                {shortDay(billDue(nextBill))}
              </span>{" "}
              {nextBill.name}
            </>
          ) : (
            "None yet"
          )
        }
        amt={bigK(monthlyBills)}
      >
        {billList}
        <div className="ms-acts">
          <button className="btn btn-sm sl ms-add" type="button" onClick={() => x.onBill(null)}>
            <Ic id="i-plus" />
            Add a bill
          </button>
        </div>
        <p className="mo-note">Caracal does not pay your bills. It sets money aside for them in your Spend pot, a yearly bill one month at a time.</p>
      </StackCard>
      <StackCard
        id="subs"
        cls="ms-subs"
        shape="shp-clover"
        open={open}
        onToggle={toggle}
        icon="i-repeat"
        name="Subscriptions"
        sub={
          nextSub ? (
            <>
              <span className="ms-faces" aria-hidden="true">
                {subsSorted.slice(0, 3).map((sb) => (
                  <i key={sb.id} className={`face-${sb.cur}`}>
                    {firstChar(sb.name)}
                  </i>
                ))}
              </span>
              {nextSub.name} {soon(daysBetween(x.today, subDue(nextSub)))}
            </>
          ) : (
            "None yet"
          )
        }
        amt={bigK(monthlySubs, subsUnits(subs, r?.rate ?? null))}
      >
        {subList}
        <div className="ms-acts">
          <button className="btn btn-sm sl ms-add" type="button" onClick={() => x.onSub(null)}>
            <Ic id="i-plus" />
            Add a subscription
          </button>
        </div>
        <p className="mo-note">Dollar subscriptions are held back in USDC, so a weaker naira does not leave you short.</p>
      </StackCard>
    </div>
  );

  return (
    <>
      <div className="mo-col">
        {hero}
        {calc}
      </div>
      <div className="mo-col">{x.spendUnits === null && !empty ? <Msg icon="i-alert" h="This did not load" p="Check your connection and try again." /> : stack}</div>
    </>
  );
}

/**
 * What the subscriptions come to each month in USDC, exact for dollar ones (never a cent off from converting kobo back,
 * adversary d17); naira ones are converted at the rate. Null when there are naira ones and no rate.
 */
function subsUnits(subs: Plans["subs"], rate: string | null): bigint | null {
  const per = (s: Plans["subs"][number]) => monthlyOf(s.amount, s.every === "year" ? 12 : 1);
  const u = subs.filter((s) => s.cur === "usd").reduce((a, s) => a + per(s), ZERO);
  const n = subs.filter((s) => s.cur === "ngn").reduce((a, s) => a + per(s), ZERO);
  if (n === ZERO) return u;
  const nu = rate ? koboUnits(n, rate) : null;
  return nu === null ? null : u + nu;
}

/** The first character of a name, whole: an emoji is two UTF-16 units and half of one is a broken character (adversary d17). */
const firstChar = (t: string) => Array.from(t)[0] ?? "";

/** "12.00 USDC and ₦4,500.00 a month": what the subscriptions come to each month, in the currency each is paid in. */
function subsLine(subs: Plans["subs"]): string {
  const per = (s: Plans["subs"][number]) => monthlyOf(s.amount, s.every === "year" ? 12 : 1);
  const u = subs.filter((s) => s.cur === "usd").reduce((a, s) => a + per(s), ZERO);
  const n = subs.filter((s) => s.cur === "ngn").reduce((a, s) => a + per(s), ZERO);
  return [u > ZERO ? `${unitsText(u)} USDC` : "", n > ZERO ? `₦${koboText(n)}` : ""].filter(Boolean).join(" and ") + " a month";
}
