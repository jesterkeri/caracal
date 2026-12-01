"use client";

// The Money page's sheets (design/site/money.html billSheet, subSheet, goalSheet, moveSheet, qStage, srcSheet,
// paySheet). Bills, subscriptions, goals and payer kinds are the person's own plans, kept in this browser: saving one
// signs nothing and moves no money. Move to Spend moves money, so it is sent from the split page (its passkey write
// and guard); this sheet only checks the security questions and opens that page with the move filled in.

import { useState, type FormEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Ic } from "@/components/design/parts";
import { Sheet } from "@/components/ui";
import { koboText, longDay, shortDay, unitsOf, unitsPlain, unitsPlain2, unitsText } from "@/lib/money/format";
import { EVERY_MONTHS, goalDates, goalMonth, monthlyOf, scaled, subMonthlyKobo, unitsToKobo, type Bill, type Every, type Goal, type Sub } from "@/lib/money/math";
import { MAX_GOALS, PLANS_CHANGED, isDay, reshare, type Kind, type Plans, type SaveResult } from "@/lib/money/plans";
import { MAX_TRIES, QLIST, answersMatch, keepsTries, makeQuestion, readQuestions, readTries, writeQuestions, writeTries } from "@/lib/money/questions";
import { payerInitials, type Pay, type Payer } from "@/lib/money/derive";
import type { DayRate } from "@/lib/money/earnings";
import { browserStore } from "@/lib/auth/wallet-binding";
import { explorerLink } from "@/lib/stellar/config";
import { splitMoveHref } from "@/lib/split/prefill";
import { Chips, N, R } from "./parts";

const ZERO = BigInt(0);
const EVERY_LABEL: Record<Every, string> = { month: "Every month", quarter: "Every 3 months", year: "Every year" };
const TYPE: Record<Kind, string> = { regular: "Regular", project: "Project", prize: "Prize or bounty" };
const NOT_KEPT = "This browser did not keep it (storage is full or blocked), so nothing changed.";

export type Open =
  | { kind: "bill"; id: string | null }
  | { kind: "sub"; id: string | null }
  | { kind: "goal"; isNew: boolean }
  | { kind: "move" }
  | { kind: "source"; payer: Payer }
  | { kind: "pay"; pay: Pay }
  | null;

type Common = {
  plans: Plans;
  wallet: string;
  today: string;
  rate: DayRate | null;
  savePlans: (p: Plans) => SaveResult;
  toast: (t: string) => void;
  onClose: () => void;
};

/** An item as text, to tell whether another tab changed it since a sheet opened (adversary d23). */
const asText = (v: unknown) => JSON.stringify(v ?? null, (_k, y: unknown) => (typeof y === "bigint" ? `${y}n` : y));
/** Why a save did not happen, or null when it did (adversary d25: another tab saved first). */
const notSaved = (r: SaveResult) => (r === true ? null : r === "changed" ? PLANS_CHANGED : NOT_KEPT);
const CHANGED_ELSEWHERE = "This was changed or deleted in another tab, so nothing changed here. Close this and open it again.";
const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** Commas and spaces are read only as thousands separators (1,000.5); anything else, like a decimal comma (1,5), is left for the parser to refuse rather than read as 15 (adversary d5). */
const clean = (v: string) => {
  const t = v.trim();
  // A real grouping never starts with 0 ("0,500" is a decimal comma, not five hundred; adversary d6).
  return /^[1-9]\d{0,2}([, ]\d{3})+(\.\d*)?$/.test(t) ? t.replace(/[, ]/g, "") : t;
};
/** Naira text to kobo, or null. */
const nairaOf = (v: string) => {
  const k = scaled(clean(v), 2);
  return k !== null && k > ZERO ? k : null;
};
/** USDC text to smallest units, or null. */
const usdcOf = (v: string) => {
  const u = unitsOf(clean(v));
  return u !== null && u > ZERO ? u : null;
};
const toNaira = (units: bigint, rate: DayRate | null) => (rate ? unitsToKobo(units, rate.rate) : null);

function AmountLine({ id, cur, after, value, onChange, label, describedBy, children }: { children?: ReactNode; id: string; cur?: ReactNode; after?: string; value: string; onChange: (v: string) => void; label: string; describedBy: string }) {
  return (
    <div className="amt-hero">
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <span className="ah-line">
        {cur && (
          <span className="ah-cur" aria-hidden="true">
            {cur}
          </span>
        )}
        <input id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={describedBy} style={{ width: `${Math.max(1, value.length) + 0.4}ch` }} autoFocus />
        {after && (
          <span className="ah-cur" aria-hidden="true" style={{ marginLeft: 8 }}>
            {after}
          </span>
        )}
      </span>
      {children}
    </div>
  );
}

const NairaSign = () => (
  <span className="ngn" aria-hidden="true">
    N
  </span>
);

export function MoneySheets(x: Common & { open: Open; goalPotUnits: bigint; goalThisMonthUnits: bigint; safeAfterMove: (units: bigint) => bigint | null; safeNow: bigint | null }) {
  const o = x.open;
  const title =
    o?.kind === "bill" ? (o.id ? "Edit bill" : "Add a bill") : o?.kind === "sub" ? (o.id ? "Edit subscription" : "Add a subscription") : o?.kind === "goal" ? (o.isNew ? "Add a goal" : x.plans.goals.length ? "Edit goal" : "Set a goal") : o?.kind === "move" ? "Move to Spend" : o?.kind === "source" ? `${payerInitials(o.payer.from)}, ${o.payer.from.slice(0, 4)}…${o.payer.from.slice(-4)}` : undefined;
  return (
    <Sheet open={o !== null} onClose={x.onClose} title={o?.kind === "pay" ? undefined : title} labelledBy={o?.kind === "pay" ? "pay-h" : undefined}>
      {o?.kind === "bill" && <BillForm key={o.id ?? "new"} {...x} id={o.id} safeShown={x.safeNow !== null} />}
      {o?.kind === "sub" && <SubForm key={o.id ?? "new"} {...x} id={o.id} />}
      {o?.kind === "goal" && <GoalForm {...x} isNew={o.isNew} />}
      {o?.kind === "move" && <MoveForm {...x} />}
      {o?.kind === "source" && <SourceForm {...x} payer={o.payer} />}
      {o?.kind === "pay" && <PayDetail pay={o.pay} onClose={x.onClose} />}
    </Sheet>
  );
}

/* ---------- bill ---------- */

function BillForm(x: Common & { id: string | null; safeShown: boolean }) {
  const b = x.id ? x.plans.bills.find((y) => y.id === x.id) : undefined;
  // The bill as it was when the sheet opened: a save never puts back fields another tab changed since (adversary d23).
  const [opened] = useState(() => asText(b));
  const [amt, setAmt] = useState(b ? koboText(b.kobo).replace(/,/g, "") : "");
  const [name, setName] = useState(b?.name ?? "");
  const [every, setEvery] = useState<Every>(b?.every ?? "month");
  const [due, setDue] = useState(b?.due ?? x.today);
  const [err, setErr] = useState<{ amt?: string; name?: string; due?: string; save?: string }>({});
  const k = nairaOf(amt);
  const help = k ? (every === "month" ? "Held back each month" : <><N kobo={monthlyOf(k, EVERY_MONTHS[every])} /> held back each month</>) : "Held back each month";

  const save = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    const bad = { amt: k ? undefined : "Enter an amount", name: n ? (n.length > 80 ? "Keep the name under 80 characters" : undefined) : "What is this bill for?", due: isDay(due) ? undefined : "Pick the date it is next due" };
    setErr(bad);
    if (bad.amt || bad.name || bad.due || !k) return;
    // Opened on a bill another tab has since deleted (adversary d6) or changed (adversary d23): nothing is saved over it.
    if (x.id && (!b || asText(b) !== opened)) return setErr({ save: CHANGED_ELSEWHERE });
    const bill: Bill = { id: b?.id ?? newId("b"), name: n, kobo: k, every, due };
    const bills = b ? x.plans.bills.map((y) => (y.id === b.id ? bill : y)) : [...x.plans.bills, bill];
    if (bills.length > 50) return setErr({ save: "You can keep up to 50 bills." });
    const no = notSaved(x.savePlans({ ...x.plans, bills }));
    if (no) return setErr({ save: no });
    x.onClose();
    // Safe to spend is named only when it is shown, on a current tax estimate (adversary d19).
    const share = `₦${koboText(monthlyOf(k, EVERY_MONTHS[every]))} a month`;
    x.toast(x.safeShown ? `${n} saved. Safe to spend now sets aside ${share} for it.` : `${n} saved. Its share is ${share}; Safe to spend will set it aside once it can be shown.`);
  };
  const del = () => {
    if (!b) return;
    const no = notSaved(x.savePlans({ ...x.plans, bills: x.plans.bills.filter((y) => y.id !== b.id) }));
    if (no) return setErr({ save: no });
    x.onClose();
    x.toast(`${b.name} deleted.`);
  };
  return (
    <form noValidate onSubmit={save}>
      <AmountLine id="b-amt" cur={<NairaSign />} value={amt} onChange={setAmt} label="Amount in naira" describedBy="b-help e-amt" >
      <span className="ah-sub num" id="b-help">
        {help}
      </span>
      <span className="fe" id="e-amt" role="alert">
        {err.amt}
      </span>
      </AmountLine>
      <div className="tf-group">
        <div className="tf">
          <input id="f-name" className="input" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} aria-describedby="e-name" />
          <label htmlFor="f-name">Name</label>
          <span className="fe" id="e-name" role="alert">
            {err.name}
          </span>
        </div>
        <div className="tf tf-row">
          <span className="tf-k" id="every-l">How often</span>
          <span className="tf-v" />
          <Chips cls="due" labelledBy="every-l" value={every} options={(Object.keys(EVERY_LABEL) as Every[]).map((v) => [v, EVERY_LABEL[v]])} onChange={setEvery} />
        </div>
        <div className="tf">
          <input id="f-due" className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-describedby="e-due" />
          <label htmlFor="f-due">Next due</label>
          <span className="fe" id="e-due" role="alert">
            {err.due}
          </span>
        </div>
      </div>
      {err.save && <p className="msg msg-bad">{err.save}</p>}
      <div className={`nv-btns ${b ? "split" : ""}`}>
        {b && (
          <button className="btn btn-text danger sl" type="button" onClick={del}>
            Delete
          </button>
        )}
        <button className="btn btn-green sl" type="submit">
          {b ? "Save" : "Add bill"}
        </button>
      </div>
      <p className="nv-fine right">Caracal does not pay it. It sets money aside for it in your Spend pot.</p>
    </form>
  );
}

/* ---------- subscription ---------- */

function SubForm(x: Common & { id: string | null }) {
  const s = x.id ? x.plans.subs.find((y) => y.id === x.id) : undefined;
  const [opened] = useState(() => asText(s));
  const [cur, setCur] = useState<"usd" | "ngn">(s?.cur ?? "usd");
  const [amt, setAmt] = useState(s ? s.cur === "usd" ? unitsPlain(s.amount) : koboText(s.amount).replace(/,/g, "") : "");
  const [name, setName] = useState(s?.name ?? "");
  const [every, setEvery] = useState<"month" | "year">(s?.every ?? "month");
  const [renew, setRenew] = useState(s?.renew ?? x.today);
  const [err, setErr] = useState<{ amt?: string; name?: string; renew?: string; save?: string }>({});
  const amount = cur === "usd" ? usdcOf(amt) : nairaOf(amt);
  const per = amount ? monthlyOf(amount, every === "year" ? 12 : 1) : null;
  const perK = amount && cur === "usd" && x.rate ? subMonthlyKobo({ id: "", name: "", cur, amount, every, renew }, x.rate.rate) : null;
  const help = !per ? (cur === "usd" ? "Held back in USDC" : "Held back in naira") : cur === "usd" ? <>{unitsText(per)} USDC held back a month{perK !== null && <>, about <N kobo={perK} /></>}</> : <><N kobo={per} /> held back a month</>;

  const save = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    const bad = { amt: amount ? undefined : "Enter the price", name: n ? (n.length > 80 ? "Keep the name under 80 characters" : undefined) : "What is this subscription?", renew: isDay(renew) ? undefined : "Pick the date it next renews" };
    setErr(bad);
    if (bad.amt || bad.name || bad.renew || !amount) return;
    if (x.id && (!s || asText(s) !== opened)) return setErr({ save: CHANGED_ELSEWHERE });
    const sub: Sub = { id: s?.id ?? newId("s"), name: n, cur, amount, every, renew };
    const subs = s ? x.plans.subs.map((y) => (y.id === s.id ? sub : y)) : [...x.plans.subs, sub];
    if (subs.length > 50) return setErr({ save: "You can keep up to 50 subscriptions." });
    const no = notSaved(x.savePlans({ ...x.plans, subs }));
    if (no) return setErr({ save: no });
    x.onClose();
    x.toast(`${n} saved.`);
  };
  const del = () => {
    if (!s) return;
    const no = notSaved(x.savePlans({ ...x.plans, subs: x.plans.subs.filter((y) => y.id !== s.id) }));
    if (no) return setErr({ save: no });
    x.onClose();
    x.toast(`${s.name} deleted.`);
  };
  return (
    <form noValidate onSubmit={save}>
      <AmountLine id="s-amt" cur={cur === "usd" ? "$" : <NairaSign />} value={amt} onChange={setAmt} label="Price" describedBy="s-help e-samt" >
      <span className="ah-sub num" id="s-help">
        {help}
      </span>
      <span className="fe" id="e-samt" role="alert">
        {err.amt}
      </span>
        <Chips label="Paid in" value={cur} options={[["usd", "US dollars"], ["ngn", "Naira"]]} onChange={setCur} />
      </AmountLine>
      <div className="tf-group">
        <div className="tf">
          <input id="f-sname" className="input" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} aria-describedby="e-sname" />
          <label htmlFor="f-sname">Name</label>
          <span className="fe" id="e-sname" role="alert">
            {err.name}
          </span>
        </div>
        <div className="tf tf-row">
          <span className="tf-k" id="subev-l">How often</span>
          <span className="tf-v" />
          <Chips cls="due" labelledBy="subev-l" value={every} options={[["month", "Every month"], ["year", "Every year"]]} onChange={setEvery} />
        </div>
        <div className="tf">
          <input id="f-renew" className="input" type="date" value={renew} onChange={(e) => setRenew(e.target.value)} aria-describedby="e-renew" />
          <label htmlFor="f-renew">Next renewal</label>
          <span className="fe" id="e-renew" role="alert">
            {err.renew}
          </span>
        </div>
      </div>
      {err.save && <p className="msg msg-bad">{err.save}</p>}
      <div className={`nv-btns ${s ? "split" : ""}`}>
        {s && (
          <button className="btn btn-text danger sl" type="button" onClick={del}>
            Delete
          </button>
        )}
        <button className="btn btn-green sl" type="submit">
          {s ? "Save" : "Add subscription"}
        </button>
      </div>
      <p className="nv-fine right">Caracal does not pay it. It sets money aside for it in your Spend pot.</p>
    </form>
  );
}

/* ---------- goal ---------- */

function GoalForm(x: Common & { isNew: boolean; goalPotUnits: bigint; goalThisMonthUnits: bigint }) {
  const goals = x.plans.goals;
  // Which goal this sheet edits is fixed when it opens, by id: another tab may pick, add or delete goals meanwhile, and a
  // save must never land on a goal the person was not editing (adversary d4).
  const [mode, setMode] = useState(() => {
    const isNew = (x.isNew || goals.length === 0) && goals.length < MAX_GOALS;
    return { isNew, id: isNew ? null : ((goals[x.plans.gi] ?? goals[0])?.id ?? null) };
  });
  const isNew = mode.isNew;
  const g = isNew ? undefined : goals.find((y) => y.id === mode.id);
  // The goal as it was when the sheet opened (or last saved here): a save never puts back what another tab changed since,
  // its target, date, name or share (adversary d23).
  const [opened, setOpened] = useState(() => asText(g));
  const changed = () => !isNew && (!g || asText(g) !== opened);
  const choices = goalDates(x.today);
  if (g && !choices.includes(g.by)) choices.unshift(g.by);
  const [amt, setAmt] = useState(g ? unitsPlain(g.target) : "");
  const [name, setName] = useState(g?.name ?? "");
  const [by, setBy] = useState(g?.by ?? choices[0]!);
  const n = goals.length + (isNew ? 1 : 0);
  const [share, setShare] = useState(isNew ? Math.round(100 / n) : (g?.share ?? 100));
  const stored = readQuestions(browserStore, x.wallet);
  const [editQ, setEditQ] = useState(stored === null);
  const [qs, setQs] = useState<[string, string]>([stored?.[0]?.q ?? QLIST[0]!, stored?.[1]?.q ?? QLIST[1]!]);
  const [as, setAs] = useState<[string, string]>(["", ""]);
  // Changing questions already set needs their current answers, as taking money out early does, so the questions and
  // the 24-hour pause cannot be got past from here. A wrong answer counts as a try.
  const [old, setOld] = useState<[string, string]>(["", ""]);
  const [err, setErr] = useState<{ amt?: string; name?: string; q?: string; old?: string; save?: string }>({});
  const [busy, setBusy] = useState(false);

  const t = usdcOf(amt);
  // The share this goal has once saved: reshare gives it the stepper's share, or all of it when it is the only goal.
  // The monthly need as the Savings tab will show it (adversary d11): this month's arrivals still in the pot set apart.
  const q = t ? goalMonth({ id: "", name: "", target: t, by, share: n === 1 ? 100 : share }, x.goalPotUnits, x.goalThisMonthUnits, x.today).quota : null;
  const tK = t ? toNaira(t, x.rate) : null;
  const qK = q ? toNaira(q, x.rate) : null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const nm = name.trim();
    const bad: typeof err = { amt: t ? undefined : "Enter a target", name: nm ? (nm.length > 80 ? "Keep the name under 80 characters" : undefined) : "What are you saving for?" };
    if (editQ) {
      if (qs[0] === qs[1]) bad.q = "Pick two different questions";
      else if (!as[0].trim() || !as[1].trim()) bad.q = "Answer both questions";
    }
    setErr(bad);
    if (bad.amt || bad.name || bad.q || !t) return;
    if (changed() || (isNew && goals.length >= MAX_GOALS)) return setErr({ save: "Your goals were changed in another tab, so nothing changed here. Close this and open it again." });
    setBusy(true);
    try {
      // Read again at the press: another tab may have set or changed the questions, or paused, since this sheet opened.
      const current = editQ ? readQuestions(browserStore, x.wallet) : null;
      if (current && !stored) return setErr({ old: "Security questions were just set in another tab. Close this and open it again. Nothing changed." });
      if (current) {
        if (readTries(browserStore, x.wallet).pausedUntil !== null) return setErr({ old: "Too many wrong answers, so your questions can be changed after the 24-hour pause. Nothing changed." });
        if (!keepsTries(browserStore, x.wallet)) return setErr({ old: "This browser is not keeping Caracal's data, so it cannot keep count of wrong answers, so your questions cannot be changed here. Allow site data for Caracal and try again. Nothing changed." });
        if (!(await answersMatch(current, old))) {
          const tries = readTries(browserStore, x.wallet).tries + 1;
          if (!writeTries(browserStore, x.wallet, tries)) return setErr({ old: "This browser is not keeping Caracal's data, so it cannot keep count of wrong answers, so your questions cannot be changed here. Allow site data for Caracal and try again. Nothing changed." });
          return setErr({ old: tries >= MAX_TRIES ? "That does not match, so taking money out early from here and changing your questions are paused for 24 hours. Nothing changed. Your passkey still controls your money." : `That does not match your current answers. ${MAX_TRIES - tries} ${MAX_TRIES - tries === 1 ? "try" : "tries"} left. Nothing changed.` });
        }
        // A pause may have begun (another tab, or the Move sheet) while the answers were being checked.
        if (readTries(browserStore, x.wallet).pausedUntil !== null) return setErr({ old: "Too many wrong answers, so your questions can be changed after the 24-hour pause. Nothing changed." });
        writeTries(browserStore, x.wallet, 0);
      }
      const made = editQ ? [await makeQuestion(qs[0], as[0]), await makeQuestion(qs[1], as[1])] : null;
      const goal: Goal = { id: g?.id ?? newId("g"), name: nm, target: t, by, share: 100 };
      let next = isNew ? [...goals, goal] : goals.map((y) => (y.id === g!.id ? { ...goal, share: y.share } : y));
      const i = isNew ? next.length - 1 : next.findIndex((y) => y.id === goal.id);
      next = reshare(next, i, next.length === 1 ? 100 : share);
      // The goal first, then the questions, so a refused save changes nothing and a refused question write is named.
      const no = notSaved(x.savePlans({ ...x.plans, goals: next, gi: i }));
      if (no) return setErr({ save: no });
      // From here the goal exists: a retry after a refused question write edits it, never adds it again (adversary d8).
      if (isNew) setMode({ isNew: false, id: goal.id });
      setOpened(asText(next[i]));
      if (made && !writeQuestions(browserStore, x.wallet, made)) return setErr({ save: current ? `${nm} is saved, but this browser did not keep your new questions, so your earlier ones still apply.` : `${nm} is saved, but this browser did not keep your security questions. Try again.` });
      x.onClose();
      x.toast(`${nm} saved.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={save}>
      <AmountLine id="g-amt" cur="$" value={amt} onChange={setAmt} label="Target in US dollars" describedBy="g-help e-gamt" >
      <span className="ah-sub num" id="g-help">
        {t ? <>{unitsText(t)} USDC{tK !== null && <>, about <N kobo={tK} /></>}</> : "Target in USDC"}
      </span>
      <span className="fe" id="e-gamt" role="alert">
        {err.amt}
      </span>
      </AmountLine>
      <div className="tf-group">
        <div className="tf">
          <input id="f-gname" className="input" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} aria-describedby="e-gname" />
          <label htmlFor="f-gname">What it&apos;s for</label>
          <span className="fe" id="e-gname" role="alert">
            {err.name}
          </span>
        </div>
        <div className="tf tf-row">
          <span className="tf-k" id="by-l">Reach it by</span>
          <span className="tf-v" />
          <Chips cls="due" labelledBy="by-l" value={by} options={choices.map((d) => [d, longDay(d)])} onChange={setBy} />
        </div>
      </div>
      <p className="mo-out num" aria-live="polite">
        {q === null ? "Enter a target to see how much to put aside each month." : q > ZERO ? <>That&apos;s <b>{unitsText(q)} USDC a month</b>{qK !== null && <>, about <N kobo={qK} /></>}.</> : "You already have enough in your Goal pot."}
      </p>
      {n >= 2 && (
        <div className="gs-row">
          <span className="gs-l" id="gs-l">
            Share of your Goal money
            <br />
            <small>Your other {n === 2 ? "goal shares" : "goals share"} the rest.</small>
          </span>
          <span className="gs-step" role="group" aria-labelledby="gs-l">
            <button type="button" aria-label="Smaller share" disabled={share <= 10} onClick={() => setShare((v) => Math.max(10, v - 5))}>
              −
            </button>
            <b className="num" aria-live="polite">
              {share}%
            </b>
            <button type="button" aria-label="Bigger share" disabled={share >= 90} onClick={() => setShare((v) => Math.min(90, v + 5))}>
              +
            </button>
          </span>
        </div>
      )}
      <div className="gm">
        <p className="gm-h">How Caracal keeps it</p>
        <div className="gm-opts">
        <p className="gm-opt" aria-current="true">
          <span className="gm-oi" aria-hidden="true">
            <Ic id="i-unlock" />
          </span>
          <span className="gm-ot">
            <b>Flexible</b>
            <small>You can take money out before the date. From here you answer your security questions first, a pause to think twice in this browser; your passkey protects the money, and the Split page can move it too.</small>
          </span>
          <span className="gm-dot" aria-hidden="true" />
        </p>
        </div>
        {editQ ? (
          <div className="gm-qs">
            {stored && (
              <>
                <p className="gm-h">First answer your current questions</p>
                {stored.map((sq, i) => (
                  <label key={`old-${i}`} className="gm-f">
                    <span>{sq.q}</span>
                    <input className="input" autoComplete="off" placeholder="Current answer" value={old[i]} onChange={(e) => setOld((v) => (i === 0 ? [e.target.value, v[1]] : [v[0], e.target.value]))} aria-describedby="e-gold" />
                  </label>
                ))}
                <span className="fe" id="e-gold" role="alert">
                  {err.old}
                </span>
              </>
            )}
            <p className="gm-h">{stored ? "Your new security questions" : "Your security questions"}</p>
            {[0, 1].map((i) => (
              <div key={i} className="gm-pair">
                <label className="gm-f">
                  <span>Question {i + 1}</span>
                  <select className="select" value={qs[i]} onChange={(e) => setQs((v) => (i === 0 ? [e.target.value, v[1]] : [v[0], e.target.value]))}>
                    {QLIST.map((qq) => (
                      <option key={qq}>{qq}</option>
                    ))}
                  </select>
                </label>
                <label className="gm-f">
                  <span className="sr-only">Answer {i + 1}</span>
                  <input className="input" autoComplete="off" placeholder="Your answer" value={as[i]} onChange={(e) => setAs((v) => (i === 0 ? [e.target.value, v[1]] : [v[0], e.target.value]))} />
                </label>
              </div>
            ))}
            <span className="fe" role="alert">
              {err.q}
            </span>
            <p className="nv-fine">Caracal keeps only a scrambled copy of your answers, in this browser. They are a pause to make you think twice; your passkey is what protects your money.</p>
          </div>
        ) : (
          <p className="gm-set">
            <span>
              <Ic id="i-check" />
              Security questions are set
            </span>
            <button type="button" className="gm-link sl" onClick={() => setEditQ(true)}>
              Change them
            </button>
          </p>
        )}
      </div>
      {err.save && <p className="msg msg-bad">{err.save}</p>}
      <div className="nv-btns">
        <button className="btn btn-green sl" type="submit" disabled={busy}>
          {g ? "Save goal" : "Set goal"}
        </button>
      </div>
      <p className="nv-fine right">A goal is a plan. Changing it moves no money.</p>
    </form>
  );
}

/* ---------- move Goal to Spend ---------- */

function MoveForm(x: Common & { goalPotUnits: bigint; goalThisMonthUnits: bigint; safeAfterMove: (units: bigint) => bigint | null; safeNow: bigint | null }) {
  const pot = x.goalPotUnits;
  const g = x.plans.goals[x.plans.gi] ?? x.plans.goals[0];
  // Once the goal's date has passed, a move is not "before" it; the questions are still asked (adversary d22).
  const passed = g !== undefined && g.by < x.today;
  const [amt, setAmt] = useState(unitsPlain2(pot));
  const [stage, setStage] = useState<"amount" | "questions" | "paused" | "unkept">(() => (readTries(browserStore, x.wallet).pausedUntil !== null ? "paused" : "amount"));
  // Wrong tries in this sheet, also when this browser stops keeping the stored count mid-way: the sheet still pauses after three.
  const [mine, setMine] = useState(0);
  const [as, setAs] = useState<string[]>(["", ""]);
  const [err, setErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const qs = readQuestions(browserStore, x.wallet);
  const v = usdcOf(amt);
  const ok = v !== null && v <= pot;
  const vK = v ? toNaira(v, x.rate) : null;
  const after = ok ? x.safeAfterMove(v) : null;
  // Never shown as going down: two roundings of the same money can differ by a kobo (adversary d7 suspicion).
  const up = after !== null && x.safeNow !== null ? (after > x.safeNow ? after - x.safeNow : ZERO) : null;
  // The goals whose shortfall this month grows with the move, by the same figure Safe to spend holds back for them. A
  // smaller gain with none of them growing is held back for bills, subscriptions or tax instead (adversary d21).
  const shortOf = (goal: Goal, p: bigint) => goalMonth(goal, p, x.goalThisMonthUnits, x.today).short;
  const shorter = ok ? x.plans.goals.filter((goal) => shortOf(goal, pot - v) > shortOf(goal, pot)).map((goal) => goal.name) : [];
  const go = () => window.location.assign(splitMoveHref(unitsPlain(v!)));

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (!v) return setErr("Enter an amount");
    if (!ok) return setErr(`Your Goal pot has ${unitsPlain2(pot)} USDC`);
    setErr(undefined);
    // Questions set are asked even when no goal is kept here (plans cleared, or another browser's): they guard the pot.
    if (!qs) return go();
    // The questions are offered only where the count of wrong answers is kept, so refused storage gives no unlimited guesses.
    setStage(readTries(browserStore, x.wallet).pausedUntil !== null ? "paused" : !keepsTries(browserStore, x.wallet) ? "unkept" : "questions");
  };
  const check = async (e: FormEvent) => {
    e.preventDefault();
    if (!qs) return go();
    // Read the pause again at the press: another tab or sheet may have used up the tries since this one opened.
    if (readTries(browserStore, x.wallet).pausedUntil !== null) return setStage("paused");
    setBusy(true);
    try {
      if (await answersMatch(qs, as)) {
        // ...or while the answers were being checked.
        if (readTries(browserStore, x.wallet).pausedUntil !== null) return setStage("paused");
        writeTries(browserStore, x.wallet, 0);
        return go();
      }
      const tries = Math.max(readTries(browserStore, x.wallet).tries, mine) + 1;
      writeTries(browserStore, x.wallet, tries);
      setMine(tries);
      if (tries >= MAX_TRIES) return setStage("paused");
      setErr(`That does not match. ${MAX_TRIES - tries} ${MAX_TRIES - tries === 1 ? "try" : "tries"} left.`);
    } finally {
      setBusy(false);
    }
  };

  if (stage === "paused" || stage === "unkept")
    return (
      <form
        className="nv-center"
        role="status"
        aria-live="polite"
        onSubmit={(e) => {
          e.preventDefault();
          x.onClose();
        }}
      >
        <span className="fail-shape" aria-hidden="true">
          <Icon id="i-lock" className="ic" />
        </span>
        <h2>{stage === "paused" ? "Paused for 24 hours" : "Not available in this browser"}</h2>
        <p>{stage === "paused" ? "Too many wrong answers, so taking money out early from here is paused until tomorrow. Your money has not moved, and your passkey still controls it." : "This browser is not keeping Caracal's data, so it cannot keep count of wrong answers, so taking money out early is not offered here. Allow site data for Caracal and try again. Your money has not moved."}</p>
        <button className="btn btn-text sl" type="submit">
          OK
        </button>
      </form>
    );

  if (stage === "questions" && qs)
    return (
      <form noValidate onSubmit={check}>
        <p className="small">
          You are taking {unitsPlain2(v!)} USDC out of your Goal pot{g && !passed ? ` before ${longDay(g.by)}` : ""}. Answer these, then confirm the move with your passkey on your split page.
        </p>
        {qs.map((qq, i) => (
          <label key={i} className="field">
            {qq.q}
            <input className="input" autoComplete="off" placeholder="Your answer" value={as[i]} onChange={(e) => setAs((a) => a.map((y, k) => (k === i ? e.target.value : y)))} autoFocus={i === 0} />
          </label>
        ))}
        <span className="fe" role="alert">
          {err}
        </span>
        <div className="nv-btns">
          <button className="btn btn-text sl" type="button" onClick={x.onClose}>
            Cancel
          </button>
          <button className="btn btn-green sl" type="submit" disabled={busy}>
            Check answers
          </button>
        </div>
        <p className="nv-fine right">
          {MAX_TRIES - Math.max(readTries(browserStore, x.wallet).tries, mine)} {MAX_TRIES - Math.max(readTries(browserStore, x.wallet).tries, mine) === 1 ? "try" : "tries"} left before this sheet pauses early moves for 24 hours.
        </p>
      </form>
    );

  return (
    <form noValidate onSubmit={next}>
      {qs && (
        <p className="gm-note">
          <Ic id="i-unlock" />
          <span>
            Flexible savings: moving money out{g && !passed ? ` before ${longDay(g.by)}` : " of your Goal pot"} from here asks your security questions first, a pause to think twice in this browser. Your passkey is what protects the money, and the Split page can move it too.
          </span>
        </p>
      )}
      <AmountLine id="m-amt" after="USDC" value={amt} onChange={setAmt} label="Amount in USDC" describedBy="m-help e-mamt" >
      <span className="ah-sub num" id="m-help">
        {vK !== null && <>About <N kobo={vK} />, </>}from your Goal pot of {unitsPlain2(pot)} USDC
      </span>
      <span className="fe" id="e-mamt" role="alert">
        {err}
      </span>
      </AmountLine>
      <div className="qchips">
        {(
          [
            [25, "25%"],
            [50, "Half"],
            [100, "All"],
          ] as const
        ).map(([p, l]) => (
          <button key={p} type="button" className="dchip sl" onClick={() => setAmt(unitsPlain2((pot * BigInt(p)) / BigInt(100)))}>
            {l}
          </button>
        ))}
      </div>
      {ok && up !== null && vK !== null && g && (
        <p className="mo-out num" aria-live="polite">
          {/* Three roundings (the move, the pot before and after it) can differ by a kobo with no change in the goal's
              need, so only a larger gap means something extra is held back (adversary d20). */}
          {vK - up > BigInt(1) && shorter.length > 0 ? (
            <>
              Safe to spend goes up by about <b><N kobo={up} /></b>, not the full <N kobo={vK} />. {shorter.join(" and ")} will then need more each month, and the extra is held back.
            </>
          ) : vK - up > BigInt(1) ? (
            // The goals need no more, so the rest goes first to what Safe to spend sets aside (adversary d21).
            <>
              Safe to spend goes up by about <b><N kobo={up} /></b>, not the full <N kobo={vK} />: the rest first covers what Safe to spend sets aside for your bills, subscriptions or tax.
            </>
          ) : (
            // Nothing extra is held back (adversary d8): this month's need is still met, which says nothing of the whole
            // target, so the sheet does not say the pot covers the goal (adversary d24).
            <>
              Safe to spend goes up by about <b><N kobo={up} /></b>, all of the <N kobo={vK} /> you move. What {g.name} needs this month is still met.
            </>
          )}
        </p>
      )}
      <div className="nv-btns">
        <button className="btn btn-text sl" type="button" onClick={x.onClose}>
          Cancel
        </button>
        <button className="btn btn-green sl" type="submit">
          Move
        </button>
      </div>
      <p className="nv-fine right">You confirm it with your passkey on your split page, where the move is filled in.</p>
    </form>
  );
}

/* ---------- a payer's kind of income ---------- */

function SourceForm(x: Common & { payer: Payer }) {
  const p = x.payer;
  const [kind, setKind] = useState<Kind>(p.kind);
  const [err, setErr] = useState<string | undefined>();
  // What this client's record was when the sheet opened: if another tab changed it since, nothing is saved over it (adversary d16).
  const [opened] = useState(() => JSON.stringify(x.plans.sources[p.from] ?? null));
  const put = (src: Plans["sources"][string], said: string) => {
    if (JSON.stringify(x.plans.sources[p.from] ?? null) !== opened) return setErr("This was changed in another tab, so nothing changed here. Close this and open it again.");
    const no = notSaved(x.savePlans({ ...x.plans, sources: { ...x.plans.sources, [p.from]: src } }));
    if (no) return setErr(no);
    x.onClose();
    x.toast(said);
  };
  const cur = x.plans.sources[p.from];
  return (
    <div>
      <p className="for-sum num">
        <b>{unitsText(p.yearUnits)} USDC</b> received in {x.today.slice(0, 4)}
      </p>
      <div className="tf-group">
        <div className="tf tf-row">
          <span className="tf-k" id="ty-l">Kind of income</span>
          <span className="tf-v" />
          <Chips cls="due" labelledBy="ty-l" value={kind} options={(Object.keys(TYPE) as Kind[]).map((k) => [k, TYPE[k]])} onChange={setKind} />
        </div>
      </div>
      <p className="nv-fine">Regular is what you can count on most months, like a retainer or a salary. Projects and prizes are one-off, so Caracal leaves them out of your regular income.</p>
      {err && <p className="msg msg-bad">{err}</p>}
      <div className="nv-btns split">
        {p.kind === "regular" ? (
          <button className={`btn btn-text sl ${p.ended ? "" : "danger"}`} type="button" onClick={() => put(p.ended ? { kind: "regular" } : { kind: "regular", ended: true }, p.ended ? "Marked as paying again." : "Marked as ended.")}>
            {p.ended ? "They're paying again" : "Mark as ended"}
          </button>
        ) : (
          <span />
        )}
        <button className="btn btn-green sl" type="button" onClick={() => put({ ...(cur ?? {}), kind, ...(kind === "regular" ? {} : { ended: undefined }) }, "Saved.")}>
          Save
        </button>
      </div>
    </div>
  );
}

/* ---------- one payment ---------- */

function PayDetail({ pay: p, onClose }: { pay: Pay; onClose: () => void }) {
  const spend = p.units - p.taxUnits - p.goalUnits;
  return (
    <>
      <div className="dt-head">
        <span className="lic shp-cookie c-green who-ic">{payerInitials(p.from)}</span>
        <span className="lt">
          <b id="pay-h">
            {p.from.slice(0, 4)}…{p.from.slice(-4)}
          </b>
          <span>{p.invoiceRef ? `Invoice ${p.invoiceRef}` : "Paid into your split"}</span>
        </span>
        <span className="stchip st-paid">Paid</span>
        <button className="ib sl dt-x" type="button" aria-label="Close" onClick={onClose}>
          <Ic id="i-x" />
        </button>
      </div>
      <div className="dt-amt num">
        {unitsText(p.units)}
        <small>USDC</small>
      </div>
      <p className="dt-ngn num">
        {p.kobo !== null && p.rate ? (
          <>
            <N kobo={p.kobo} /> on {shortDay(p.date)} at <R rate={p.rate.rate} /> per USD,{" "}
            <a className="lnkx" href="https://www.cbn.gov.ng/rates/ExchRateByCurrency.html" target="_blank" rel="noopener noreferrer">
              CBN official rate
            </a>
            {p.rate.day !== p.date ? ` of ${shortDay(p.rate.day)}, the latest CBN published on or before that day` : ""}
          </>
        ) : p.rateUnread ? (
          // The list was not read, so what CBN published is not known here (adversary d21).
          "CBN's rate list could not be read just now, so this payment has no naira value here. Reload the page to try again."
        ) : p.rateUnclear ? (
          // CBN's list holds that day with no single readable rate, so no rate is taken from an earlier day (adversary d34).
          `CBN's rate list has no single readable rate for ${shortDay(p.rateUnclear)}, so this payment has no naira value here.`
        ) : (
          "No CBN rate was published within 10 days before this payment, so it has no naira value here."
        )}
      </p>
      <dl className="dt-facts">
        <div>
          <dt>Received</dt>
          <dd>{longDay(p.date)}</dd>
        </div>
        {p.invoiceRef && (
          <div>
            <dt>Invoice</dt>
            <dd>{p.invoiceRef}</dd>
          </div>
        )}
        <div>
          <dt>From</dt>
          <dd className="addr">{p.from}</dd>
        </div>
      </dl>
      <h3 className="dt-h">Split as it arrived</h3>
      <ul className="dt-split num">
        {(
          [
            ["Tax", p.taxUnits, "d-tax"],
            ["Goal", p.goalUnits, "d-goal"],
            ["Spend", spend, "d-spend"],
          ] as const
        ).map(([n, v, c]) => (
          <li key={n}>
            <i className={c} />
            {n}
            <b>{unitsText(v)} USDC</b>
          </li>
        ))}
      </ul>
      <div className="dt-links">
        <a className="lnk sl" href={explorerLink("tx", p.txHash)} target="_blank" rel="noopener noreferrer">
          See the payment on Stellar Expert
          <Ic id="i-out" />
        </a>
      </div>
    </>
  );
}
