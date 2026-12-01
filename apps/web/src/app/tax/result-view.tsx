"use client";

// Shows what /tax/estimate answered. Every naira figure here is the engine's,
// shown with its rule and source; a refusal shows its reasons and no numbers.

import { useState } from "react";
import { Ic } from "@/components/design/parts";
import { CalcPaws, ProfileCat } from "@/components/design/profile-parts";
import { explorerLink } from "@/lib/stellar/config";
import { scaled } from "@/lib/money/math";
import type { Estimate } from "@caracal/tax";
import type { Context, PaymentRow, TaxOutcome } from "@/lib/tax/pipeline";

export const NOT_ADVICE = "Estimate, not tax advice.";

/** "1234567.5" to "1,234,567.5". Text only, so no float rounding can touch it. */
export function group(amount: string): string {
  const [whole = "", frac] = amount.split(".");
  const g = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === undefined ? g : `${g}.${frac}`;
}

/**
 * A rate written as a fraction ("0.1000", "0.075") shown as a percentage ("10%", "7.5%"). The text is shifted by
 * two decimal places as text, so no float rounding can touch it; anything that is not a plain decimal is shown as is.
 */
export function pct(rate: string): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(rate);
  if (!m) return rate;
  const frac = (m[2] ?? "").padEnd(2, "0");
  const whole = `${m[1]}${frac.slice(0, 2)}`.replace(/^0+(?=\d)/, "");
  const rest = frac.slice(2).replace(/0+$/, "");
  return `${whole}${rest === "" ? "" : `.${rest}`}%`;
}

const naira = (s: string) => `N${group(s)}`;
const time = (iso: string) => iso.replace("T", " ").replace("Z", " UTC");

/** A card of the design's stack (.ms-card), as design/site/tax.html draws it: a shape, its name, a summary line and its
 *  figure in the head; the detail in the body. Each opens closed (Joshua, 1 Dec) and opens and closes from its head. A
 *  closed card's body leaves the tab order. */
function Card({ tone, shape, icon, title, sub, amt, children }: { tone: string; shape: string; icon: string; title: string; sub: string; amt?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // One result is on the page at a time, so its titles name its cards (no useId: the page tests fake only useState).
  const id = `tc-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section className={`ms-card ${tone}`} data-open={open} aria-labelledby={`${id}-h`}>
      <h2 className="tx-card-h">
        <button className="ms-head sl" type="button" id={`${id}-h`} aria-expanded={open} aria-controls={`${id}-b`} onClick={() => setOpen((o) => !o)}>
          <span className={`ms-ic ${shape}`} aria-hidden="true">
            <Ic id={icon} />
          </span>
          <span className="lt">
            <b>{title}</b>
            <span className="ms-sub">{sub}</span>
          </span>
          {amt !== undefined && <span className="ms-amt num">{amt}</span>}
        </button>
      </h2>
      <div className="ms-body" id={`${id}-b`} inert={!open}>
        <div className="tx-card-in">{children}</div>
      </div>
    </section>
  );
}

/** A naira figure as the design's card amount: "N2,915,963" with ".00" raised, the N drawn as ₦ by CSS (.tx-n). */
function Big({ s }: { s: string }) {
  const [whole = "", dec] = group(s).split(".");
  return (
    <span className="ms-big tx-n">
      {`N${whole}`}
      {dec !== undefined && <span className="dec">.{dec}</span>}
    </span>
  );
}

/** What was read. Under a refusal (`estimated` false) it claims no coverage: no estimate was made (adversary t18). */
function Coverage({ c, estimated }: { c: Context; estimated: boolean }) {
  if (!estimated) {
    return (
      <Card tone="ms-bills" shape="shp-cookie" icon="i-cal" title="What this is based on" sub={`Payments read through ledger ${c.coverage.toLedger}`}>
        <p className="tx-p">
          Payments into your split contract{" "}
          <a className="link addr" href={explorerLink("contract", c.splitContract)}>
            {c.splitContract}
          </a>
          , read from Stellar testnet, from {time(c.coverage.from)} (ledger {c.coverage.fromLedger}) through ledger {c.coverage.toLedger}, which closed at {time(c.coverage.to)}. The
          public Stellar RPC keeps only a short window of history, so nothing earlier could be read. No estimate was made from these payments, for the reasons above.
        </p>
        <p className="tx-p">
          Payments found in that window: {c.paymentsInWindow}, of which {c.paymentsInTaxYear} fall in {c.taxYear} (Nigeria time). Checked {time(c.asOf)}.
        </p>
      </Card>
    );
  }
  return (
    <Card tone="ms-bills" shape="shp-cookie" icon="i-cal" title="What this is based on" sub={`Payments read through ledger ${c.coverage.toLedger}`}>
      <p className="tx-p">
        Payments into your split contract{" "}
        <a className="link addr" href={explorerLink("contract", c.splitContract)}>
          {c.splitContract}
        </a>
        , read from Stellar testnet.
      </p>
      <p className="tx-p">
        Covers payments your split contract recorded through ledger {c.coverage.toLedger}, which closed at {time(c.coverage.to)}. A payment recorded after that ledger is not in this
        estimate. Caracal checked that no new event arrived in the contract between reading its payments and fixing that ledger.
      </p>
      <p className="tx-p">
        History checked from {time(c.coverage.from)} (ledger {c.coverage.fromLedger}). The public Stellar RPC keeps only a short window of history, so nothing earlier could be read. An
        estimate is made only when this window covers {c.taxYear} from its start, or from the day your split contract was created (its creation record is in the window), so no
        payment recorded up to that ledger is missing.
      </p>
      <p className="tx-p">
        Payments found in that window: {c.paymentsInWindow}, of which {c.paymentsInTaxYear} fall in {c.taxYear} (Nigeria time). Computed {time(c.asOf)}.
      </p>
    </Card>
  );
}
/** A naira amount as one text run ("N1,234.50"), its first letter drawn as the design's ₦ by CSS (.tx-n). */
const Ngn = ({ s, neg = false }: { s: string; neg?: boolean }) => (
  <>
    {neg && "-"}
    <span className="tx-n">{naira(s)}</span>
  </>
);

/** The estimate as the design's brown hero (design/site/tax.html): the caracal at its calculator, the total, the line under it. */
function Hero({ e }: { e: Estimate }) {
  const [whole = "", dec] = group(e.totalTaxNgn).split(".");
  return (
    <section className="iv-hero-wrap" aria-label="Your estimate">
      <ProfileCat kind="calc" />
      <div className="iv-hero mo-hero tax">
        <h2 className="iv-k">Your {e.taxYear} estimate</h2>
        <p className="iv-big num tx-big">
          {/* One inline run, decimals inside it: copy and a reading cursor get "N1,392,248.10" without a break (adversary p10) */}
          <span className="tx-n">
            {`N${whole}`}
            {dec !== undefined && <span className="dec">.{dec}</span>}
          </span>
        </p>
        <p className="iv-sub">
          Estimated tax on <Ngn s={e.taxableIncomeNgn} /> taxable income (<Ngn s={e.grossIncomeNgn} /> income). Effective rate {pct(e.effectiveRate)}. {NOT_ADVICE}
        </p>
      </div>
      <CalcPaws />
    </section>
  );
}

/** Kobo as the engine's naira text ("120000.00"), for a figure the receipt works out from the engine's own. */
const nairaOf = (k: bigint) => `${k / BigInt(100)}.${(k % BigInt(100)).toString().padStart(2, "0")}`;

/** How the engine got there, as the design's receipt: each line a label, its detail, and its amount. */
function Worked({ e }: { e: Estimate }) {
  // Taxable income never goes below zero: relief beyond income is not used, and the receipt says so, so its lines subtract to
  // the engine's taxable income (Codex design R1 #2). The engine's own figures are shown unchanged.
  const k = (s: string) => scaled(s, 2);
  const gross = k(e.grossIncomeNgn);
  const taxable = k(e.taxableIncomeNgn);
  const relief = e.reliefs.reduce<bigint | null>((a, r) => (a === null || k(r.amountNgn) === null ? null : a + k(r.amountNgn)!), BigInt(0));
  const unused = gross !== null && taxable !== null && relief !== null ? taxable - (gross - relief) : BigInt(0);
  return (
    <section className="mo-sec">
      <div className="mo-sec-h">
        <h2>How the tax is worked out</h2>
      </div>
      <div className="mo-rcpt num" role="table" aria-label="How the tax estimate is worked out">
        <div className="rr" role="row">
          <span className="lt" role="cell">
            <b>Income</b>
          </span>
          <span className="v" role="cell">
            <Ngn s={e.grossIncomeNgn} />
          </span>
        </div>
        {e.reliefs.map((r) => (
          <div key={r.ruleId} className="rr" role="row">
            <span className="lt" role="cell">
              <b>Relief, {r.label}</b>
              <span>Rule {r.ruleId}</span>
            </span>
            <span className="v" role="cell">
              <Ngn s={r.amountNgn} neg />
            </span>
          </div>
        ))}
        {e.reliefs.length === 0 && (
          <div className="rr" role="row">
            <span className="lt" role="cell">
              <b>No reliefs applied.</b>
            </span>
          </div>
        )}
        {unused > BigInt(0) && (
          <div className="rr" role="row">
            <span className="lt" role="cell">
              <b>Relief not used</b>
              <span>Relief is more than income, and taxable income cannot go below zero</span>
            </span>
            <span className="v" role="cell">
              +<Ngn s={nairaOf(unused)} />
            </span>
          </div>
        )}
        <div className="rr" role="row">
          <span className="lt" role="cell">
            <b>Taxable income</b>
          </span>
          <span className="v" role="cell">
            <Ngn s={e.taxableIncomeNgn} />
          </span>
        </div>
        <div className="rh" role="row">
          <span role="cell">Tax rates rise in steps</span>
        </div>
        {e.bands.map((b) => (
          <div key={b.ruleId} className="rr" role="row">
            <span className="lt" role="cell">
              <b>
                <Ngn s={b.from} /> to {b.to === null ? "no limit" : <Ngn s={b.to} />} at {pct(b.rate)}:
              </b>
              <span>
                <Ngn s={b.taxableInBand} /> taxed, rule {b.ruleId}
              </span>
            </span>
            <span className="v" role="cell">
              <Ngn s={b.taxInBand} />
            </span>
          </div>
        ))}
        <div className="rr rt" role="row">
          <span className="lt" role="cell">
            <b>Estimated tax</b>
          </span>
          <span className="v" role="cell">
            <Ngn s={e.totalTaxNgn} />
          </span>
        </div>
      </div>
    </section>
  );
}

/** The design's Income card: each payment as a row with the naira it counts as, then any left out by the person's answer
 *  and any income they added from outside Caracal. */
function IncomeCard({ e, excluded }: { e: Estimate; excluded: PaymentRow[] }) {
  const n = e.incomeLines.length;
  const added = e.declaredIncomeLines.length;
  const sub = n === 0 && added === 0 ? "Nothing counted yet" : `${n} payment${n === 1 ? "" : "s"}${added ? `, ${added} added` : ""}`;
  return (
    <Card tone="ms-subs" shape="shp-clover" icon="i-chart" title="Income" sub={sub} amt={<Big s={e.grossIncomeNgn} />}>
      {/* Payments the person answered "not income" were found: never say none were (adversary t20). */}
      {n === 0 &&
        (excluded.length > 0 ? (
          <p className="tx-p">None of your {e.taxYear} payments is counted as income: you answered that each one is not income (listed below).</p>
        ) : (
          <p className="tx-p">No income payments in {e.taxYear} were found in the history window.</p>
        ))}
      {(n > 0 || excluded.length > 0 || added > 0) && (
        <ul className="list">
          {e.incomeLines.map((l) => (
            <li key={l.entryId}>
              <div className="li mo-li tx-wrap">
                <span className="lic t-green" aria-hidden="true">
                  <Ic id="i-arrive" />
                </span>
                <span className="lt">
                  <b className="num">
                    {group(l.amount)} {l.asset}
                  </b>
                  <span>
                    {l.rateDate}, at {group(l.ngnPerUnit)} naira per US dollar ({l.ratePair}, {l.rateProvider}).{" "}
                    <a className="link" href={explorerLink("tx", l.txHash)}>
                      Transaction
                    </a>
                    ,{" "}
                    <a className="link" href={l.rateSourceUrl}>
                      rate source
                    </a>
                    . Rule {l.ruleId}. Valuation basis: {l.valuationBasis}. Notes: {l.assumptionIds.join(", ") || "none"}.
                  </span>
                </span>
                <span className="mo-end">
                  <b className="num tx-n">{naira(l.ngnValue)}</b>
                </span>
              </div>
            </li>
          ))}
          {e.declaredIncomeLines.map((l, i) => (
            <li key={`d${i}`}>
              <div className="li mo-li tx-wrap">
                <span className="lic t-brown" aria-hidden="true">
                  <Ic id="i-pen" />
                </span>
                <span className="lt">
                  <b>{l.label}</b>
                  <span>{/declared by you/i.test(l.label) ? "Not checked on chain" : `${l.source}, not checked on chain`}</span>
                </span>
                <span className="mo-end">
                  <b className="num tx-n">{naira(l.amountNgn)}</b>
                </span>
              </div>
            </li>
          ))}
          {excluded.length > 0 && (
            <li>
              <div className="li mo-li tx-wrap">
                <span className="lic t-mute" aria-hidden="true">
                  <Ic id="i-alert" />
                </span>
                <span className="lt">
                  <b>Left out by your own answer</b>
                  <span>You said these are not income; Caracal did not check this on chain.</span>
                  {excluded.map((p) => (
                    <span key={p.id} className="num">
                      {p.date}: {group(p.amount)} {p.asset} from <span className="addr">{p.from}</span>, invoice reference {p.invoiceRef || "none"}
                    </span>
                  ))}
                </span>
              </div>
            </li>
          )}
        </ul>
      )}
      {n > 0 && <p className="mo-note">Each payment is valued at the official US dollar rate on the day it arrived, as shown on its row.</p>}
    </Card>
  );
}

/** The design's Your details card: the reliefs the engine applied from the person's answers, with their total. */
function DetailsCard({ e }: { e: Estimate }) {
  const k = (s: string) => scaled(s, 2);
  const total = e.reliefs.reduce<bigint | null>((a, r) => (a === null || k(r.amountNgn) === null ? null : a + k(r.amountNgn)!), BigInt(0));
  return (
    <Card
      tone="ms-bills"
      shape="shp-cookie"
      icon="i-pen"
      title="Your details"
      sub={e.declaredIncomeLines.length > 0 ? "Rent and other income" : "Rent"}
      amt={
        total !== null && total > BigInt(0) ? (
          <>
            <Big s={nairaOf(total)} />
            <small>relief</small>
          </>
        ) : undefined
      }
    >
      <ul className="list">
        {e.reliefs.map((r) => (
          <li key={r.ruleId}>
            <div className="li mo-li tx-wrap">
              <span className="lic t-brown" aria-hidden="true">
                <Ic id="i-home" />
              </span>
              <span className="lt">
                <b>{r.label}</b>
                {/* The rent the person declared, as well as the relief it earned (adversary ze2). */}
                <span>
                  {r.fromNgn !== undefined && <>From the {naira(r.fromNgn)} you declared. </>}
                  Rule {r.ruleId}
                </span>
              </span>
              <span className="mo-end">
                <b className="num tx-n">{naira(r.amountNgn)}</b>
              </span>
            </div>
          </li>
        ))}
        {e.declaredIncomeLines.map((l, i) => (
          <li key={`d${i}`}>
            <div className="li mo-li tx-wrap">
              <span className="lic t-brown" aria-hidden="true">
                <Ic id="i-pen" />
              </span>
              <span className="lt">
                <b>{l.label}</b>
                {/* The head says "other income", so it is listed here too (adversary zd1). */}
                <span>Your answer, not checked on chain</span>
              </span>
              <span className="mo-end">
                <b className="num tx-n">{naira(l.amountNgn)}</b>
              </span>
            </div>
          </li>
        ))}
        {e.reliefs.length === 0 && (
          <li>
            <div className="li mo-li tx-wrap">
              <span className="lt">
                <b>No reliefs applied</b>
                <span>No rent was given for {e.taxYear}.</span>
              </span>
            </div>
          </li>
        )}
      </ul>
      <p className="mo-note">These come from your answers above. Change them with Change your answers.</p>
    </Card>
  );
}

/** A plain name for each rule the estimate rests on, as the design names them; any other rule shows its id. */
const RULE_NAMES: Record<string, string> = {
  "NG-2026-PIT": "Tax bands",
  "NG-2026-RELIEF-RENT": "Rent relief",
  "NG-2026-VA-INCOME": "Fees paid in crypto are income",
  "NG-2026-VA-VALUATION": "Each payment valued at that day's official rate",
  "NG-2026-STAMP-CONVERSION": "Stamp duty on converting",
};

/** A note "Topic: what it means" as its topic and the rest; a note without a topic is shown whole. */
function splitNote(m: string): [string, string] {
  const i = m.indexOf(": ");
  return i > 0 && i < 90 ? [m.slice(0, i), m.slice(i + 2)] : ["", m];
}

/** The design's Sources and limits card: each rule with where it comes from (a link), then the engine's notes and limits
 *  (some say what is left out, some what is included unchecked, so they are not all called "not counted"). */
function SourcesCard({ e }: { e: Estimate }) {
  const secondary = e.sources.some((s) => s.confidence === "secondary");
  return (
    <Card
      tone="ms-outs"
      shape="shp-sunny"
      icon="i-book"
      title="Sources and limits"
      sub={`${e.sources.length} rule${e.sources.length === 1 ? "" : "s"}, ${e.informational.length} note${e.informational.length === 1 ? "" : "s"}`}
      amt={secondary ? <span className="tx-src">Summaries</span> : undefined}
    >
      <ul className="list">
        {e.sources.map((s) => (
          <li key={s.ruleId}>
            <a className="li mo-li sl tx-wrap" href={s.url} target="_blank" rel="noopener noreferrer">
              <span className="lic t-ink" aria-hidden="true">
                <Ic id="i-book" />
              </span>
              <span className="lt">
                <b>{RULE_NAMES[s.ruleId] ?? s.ruleId}</b>
                <span>
                  {s.citation} ({s.ruleId}, confidence: {s.confidence})
                </span>
              </span>
              <span className="mo-chev" aria-hidden="true">
                <Ic id="i-out" />
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="mo-note">
        Most of these figures come from secondary sources (summaries by accounting and law firms), not the gazetted law. Check them before relying on them.
      </p>
      {e.informational.length > 0 && (
        <>
          <h3 className="tx-h tx-limits">Notes and limits</h3>
          <ul className="list">
            {e.informational.map((n) => {
              const [topic, rest] = splitNote(n.message);
              return (
                <li key={n.id}>
                  <div className="li mo-li tx-wrap">
                    <span className="lic t-mute" aria-hidden="true">
                      <Ic id="i-alert" />
                    </span>
                    <span className="lt">
                      {topic && <b>{topic}</b>}
                      <span>
                        {rest} <span className="font-mono">({n.id})</span>
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

export function ResultView({ outcome }: { outcome: TaxOutcome }) {
  return (
    <>
      {outcome.status !== "ok" && <p className="mo-note tx-adv">{NOT_ADVICE}</p>}
      {outcome.status === "ok" && (
        <div className="mo-panel tx-done">
          <div className="mo-col">
            <Hero e={outcome.estimate} />
            <Worked e={outcome.estimate} />
          </div>
          <div className="mo-col">
            <div className="mo-stack">
              <IncomeCard e={outcome.estimate} excluded={outcome.context.excludedByAnswer} />
              <DetailsCard e={outcome.estimate} />
              <Coverage c={outcome.context} estimated />
              <SourcesCard e={outcome.estimate} />
            </div>
          </div>
        </div>
      )}
      {outcome.status === "refused" && (
        <>
          <section className="iv-hero-wrap" aria-label="No estimate">
            <div className="iv-hero mo-hero tax">
              <h2 className="iv-k">No estimate: Caracal refused to guess</h2>
              <p className="iv-sub">The estimate was not made, because a number built on missing or unproven data could lead to a wrong decision. Reasons:</p>
            </div>
          </section>
          <ul className="fx-list">
            {outcome.reasons.map((r, i) => (
              <li key={i} className="fx-card">
                <span className="lic t-brown" aria-hidden="true">
                  <Ic id="i-alert" />
                </span>
                <div className="fx-tx">
                  <p>{r}</p>
                </div>
              </li>
            ))}
          </ul>
          {outcome.listOnly && outcome.payments && outcome.payments.length > 0 && (
            <section className="mo-sec">
              <div className="mo-sec-h">
                <h2>Payments found in {outcome.context?.taxYear ?? "the year"}</h2>
              </div>
              <p className="mo-note">No answer is asked for these: no estimate can be made from this window, whatever they were for.</p>
              <ul className="list">
                {outcome.payments.map((p) => (
                  <li key={p.id}>
                    <div className="li mo-li tx-wrap">
                      <div className="lt">
                        <p className="num tx-s">
                          {p.date}: {group(p.amount)} {p.asset}, from <span className="addr">{p.from}</span>
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {outcome.context && (
            <div className="mo-stack">
              <Coverage c={outcome.context} estimated={false} />
            </div>
          )}
        </>
      )}
      {outcome.status === "unavailable" && (
        <section className="iv-msg">
          <span className="fail-shape" aria-hidden="true">
            <Ic id="i-alert" cls="i" />
          </span>
          <h2>No estimate</h2>
          <p>{outcome.message}</p>
        </section>
      )}
      {outcome.status === "no-contract" && (
        <section className="iv-msg">
          <span className="fail-shape" aria-hidden="true">
            <Ic id="i-alert" cls="i" />
          </span>
          <h2>No estimate</h2>
          <p>{outcome.message}</p>
          <p className="addr addr-box">{outcome.splitContract}</p>
        </section>
      )}
    </>
  );
}
