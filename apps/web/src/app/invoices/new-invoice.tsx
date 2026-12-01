"use client";

// The "New invoice" button and its sheet (design/site/invoices.html #sheet-new), with the mock's Due chooser, Save draft and
// its "Pay link ready" stage (Joshua, 1 Dec). The form, its fields and its submit handler are the page's own and arrive as
// `children`; this holds whether the sheet is open, which stage it shows, the chosen due period and the draft. The sheet
// stays open while the passkey and the network answer and shows the page's busy line and notice. An invoice opened on
// chain turns it to "Pay link ready" with the link to copy or share; any other outcome leaves the form, its message and
// the details in it. Its own components so the page's hooks stay as they are (the page tests fake them by position).

import { useEffect, useState, type ReactNode } from "react";
import { Ic } from "@/components/design/parts";
import { Loader, Sheet } from "@/components/ui";
import { formatUsdc, parseUsdc } from "@/lib/invoices/amount";
import { lagosToday } from "@/lib/money/derive";
import { shortDay } from "@/lib/money/format";

const DUE_CHOICES = [7, 14, 30] as const;
type DueDays = (typeof DUE_CHOICES)[number];

/** The due date chosen in the sheet: 7, 14 or 30 days from today, or a day picked on the calendar (Joshua, 1 Dec). */
type Due = { days: DueDays } | { on: string };
let due: Due = { days: 14 };
const dueListeners = new Set<(d: Due) => void>();
function setDue(d: Due) {
  due = d;
  dueListeners.forEach((f) => f(d));
}

/** "YYYY-MM-DD", `days` after today in Lagos. */
function dayAfter(days: number): string {
  const t = new Date(`${lagosToday()}T00:00:00Z`).getTime() + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** A picked day may be tomorrow at the earliest and a year ahead at the latest. */
const LATEST_DAYS = 365;
function pickable(on: unknown): on is string {
  return (
    typeof on === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(on) &&
    // A real day: Date.parse rolls 2027-02-30 over to 2 March, so the day must read back the same (adversary x2 note).
    !Number.isNaN(Date.parse(`${on}T00:00:00Z`)) &&
    new Date(`${on}T00:00:00Z`).toISOString().slice(0, 10) === on &&
    on >= dayAfter(1) &&
    on <= dayAfter(LATEST_DAYS)
  );
}

/** Whether a due date may still be saved now: a real day from tomorrow to a year ahead, in Lagos. A day picked on the
 *  calendar is checked again at the press, since the sheet may have stayed open past midnight (adversary x2). */
export function dueStillOk(on: string): boolean {
  return pickable(on);
}

/** The due date to save with an invoice opened now. */
export function chosenDueOn(): string {
  return "on" in due ? due.on : dayAfter(due.days);
}

/** What the page tells the sheet once an invoice is on chain: shown on "Pay link ready". */
export type Opened = {
  link: string;
  amount: string;
  client: string;
  dueOn: string;
  /** The invoice's split contract and reference, to check it again before its link is handed over. */
  split?: string;
  ref?: string;
};
const opened: { last: Opened | null; draftOf: string | null } = {
  last: null,
  draftOf: null,
};
/** The page announces an invoice confirmed on chain (or null when a new one is sent). The draft of the account whose form
 *  was sent is forgotten here, whether or not the sheet is still open (adversary v2). */
export function announceOpened(o: Opened | null) {
  opened.last = o;
  if (o && opened.draftOf !== null) {
    forgetDraft(opened.draftOf);
    opened.draftOf = null;
  }
}

const DUE_PICK_ID = "f-due-on";
const CAL = (
  <svg
    className="i"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);

/** The mock's Due row: 7, 14 or 30 days, or a day on the calendar, and the date that makes. Held while an invoice is being opened. */
export function DueRow({ disabled = false }: { disabled?: boolean } = {}) {
  const [d, setD] = useState<Due>(due);
  useEffect(() => {
    dueListeners.add(setD);
    // Drawn again the moment the Lagos day turns (Lagos is UTC+1, no summer time), so the date beside a 7, 14 or 30 day
    // chip is the one a press would save (adversary x2, zc2).
    let t: ReturnType<typeof setTimeout>;
    const atMidnight = () => {
      const now = Date.now();
      const next = (Math.floor((now + 3_600_000) / 86_400_000) + 1) * 86_400_000 - 3_600_000;
      t = setTimeout(() => {
        setD((x) => ({ ...x }));
        atMidnight();
      }, next - now + 20);
    };
    atMidnight();
    return () => {
      dueListeners.delete(setD);
      clearTimeout(t);
    };
  }, []);
  return (
    <div className="tf tf-due">
      <span className="tf-k" id="due-l">
        Due
      </span>
      <span className="tf-v num">
        {shortDay("on" in d ? d.on : dayAfter(d.days))}
      </span>
      <div className="due" role="radiogroup" aria-labelledby="due-l">
        {DUE_CHOICES.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={"days" in d && d.days === n}
            className="dchip sl"
            disabled={disabled}
            onClick={() => setDue({ days: n })}
          >
            {n} days
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={"on" in d}
          aria-label={
            "on" in d
              ? `Due on ${shortDay(d.on)}, pick another day`
              : "Pick a day"
          }
          className="dchip sl due-cal"
          disabled={disabled}
          onClick={() => {
            const input = document.getElementById(
              DUE_PICK_ID,
            ) as HTMLInputElement | null;
            if (!input) return;
            try {
              input.showPicker();
            } catch {
              input.focus();
            }
          }}
        >
          {CAL}
        </button>
      </div>
      {/* The browser's own calendar, opened by the button above; kept out of sight and out of the tab order. */}
      <input
        id={DUE_PICK_ID}
        className="due-pick"
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        min={dayAfter(1)}
        max={dayAfter(LATEST_DAYS)}
        value={"on" in d ? d.on : ""}
        disabled={disabled}
        onChange={(e) =>
          pickable(e.target.value) && setDue({ on: e.target.value })
        }
      />
    </div>
  );
}

type Draft = { amount: string; client: string; description: string; due: Due };
const draftKey = (account: string) => `caracal.invoiceDraft.${account}`;

function readDraft(account: string): Draft | null {
  try {
    const v = JSON.parse(
      window.localStorage.getItem(draftKey(account)) ?? "null",
    ) as (Omit<Partial<Draft>, "due"> & { due?: unknown }) | null;
    if (!v || typeof v !== "object") return null;
    const text = (x: unknown, max: number) =>
      typeof x === "string" ? x.slice(0, max) : "";
    return {
      amount: text(v.amount, 40),
      client: text(v.client, 120),
      description: text(v.description, 500),
      due: DUE_CHOICES.includes(v.due as DueDays)
        ? { days: v.due as DueDays }
        : pickable(v.due)
          ? { on: v.due }
          : { days: 14 },
    };
  } catch {
    return null;
  }
}
function forgetDraft(account: string) {
  try {
    window.localStorage.removeItem(draftKey(account));
  } catch {
    // nothing kept, nothing to forget
  }
}

/** The fields as they are now, and how to put a draft back into them. */
export type DraftFields = {
  account: string;
  amount: string;
  client: string;
  description: string;
  restore: (d: { amount: string; client: string; description: string }) => void;
};

/** "Save draft": keeps what is typed in this browser for this account, for the next New invoice. Nothing goes on chain. */
export function SaveDraft({
  f,
  onSaved,
}: {
  f: DraftFields;
  onSaved?: () => void;
}) {
  const [said, setSaid] = useState<string | null>(null);
  const save = () => {
    try {
      window.localStorage.setItem(
        draftKey(f.account),
        JSON.stringify({
          amount: f.amount,
          client: f.client,
          description: f.description,
          due: "on" in due ? due.on : due.days,
        }),
      );
      setSaid("Draft saved in this browser.");
      onSaved?.();
    } catch {
      setSaid("This browser would not keep the draft.");
    }
  };
  return (
    <>
      <button className="btn btn-text sl" type="button" onClick={save}>
        Save draft
      </button>
      {said && (
        <span className="sr-only" role="status">
          {said}
        </span>
      )}
    </>
  );
}

export function NewInvoice({
  busy,
  notice,
  noticeClass,
  tone,
  draft,
  children,
  heldBack,
}: {
  busy: string | null;
  notice: string | null;
  noticeClass: string;
  tone: string;
  draft: DraftFields;
  children: ReactNode;
  /** Why this invoice's link must not be handed over now (paid, cancelled, or a cancellation pending), or null. */
  heldBack?: (split: string, ref: string) => string | null;
}) {
  const [open, setOpen] = useState(false);
  // Set when this sheet's form is sent: the first answer after it decides the stage.
  const [sent, setSent] = useState(false);
  const [ready, setReady] = useState<Opened | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  if (sent && busy === null && notice !== null) {
    setSent(false);
    // announceOpened forgot the draft when the invoice opened (adversary v2).
    if (tone === "good" && opened.last) setReady(opened.last);
  }
  const start = () => {
    // An empty form takes this account's draft back, if one was saved.
    if (!draft.amount && !draft.client && !draft.description) {
      const d = readDraft(draft.account);
      if (d) {
        draft.restore(d);
        setDue(d.due);
      }
    }
    setReady(null);
    setCopied(null);
    setOpen(true);
  };
  // Home's Receive money links here as /invoices#new: the sheet opens on arrival.
  useEffect(() => {
    // Through start(), so an arrival from Receive money restores a saved draft like the button does (adversary x note).
    queueMicrotask(() => window.location.hash === "#new" && start());
  }, []);
  const close = () => {
    setSent(false);
    setReady(null);
    setCopied(null);
    setOpen(false);
  };
  // Read again at the press, as the detail pane does: another tab may have seen it paid or cancelled (Codex release R2 #2).
  const held = (o: Opened) => (heldBack && o.split && o.ref ? heldBack(o.split, o.ref) : null);
  const share = (o: Opened) => {
    const why = held(o);
    if (why) return setCopied(why);
    void navigator.share({ title: "Caracal invoice", url: o.link }).catch(() => {});
  };
  const copy = (o: Opened) => {
    const why = held(o);
    if (why) return setCopied(why);
    const link = o.link;
    const failed = () =>
      setCopied("Could not copy. Select the link above instead.");
    try {
      const p = navigator.clipboard?.writeText(link);
      if (!p) return failed();
      p.then(() => setCopied("Link copied."), failed);
    } catch {
      failed();
    }
  };
  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";
  // The mock's "Waiting for your passkey" stage, while this sheet's invoice is being opened (Joshua, 1 Dec).
  // From the press until an answer: the form does not flash back while the outcome is still being settled (adversary x note).
  const waiting = sent && (busy !== null || notice === null);
  const stroops = parseUsdc(draft.amount);
  return (
    <>
      <button className="btn btn-green sl iv-new" type="button" onClick={start}>
        <Ic id="i-plus" />
        New invoice
      </button>
      <Sheet
        open={open}
        onClose={close}
        labelledBy={
          ready ? "ready-title" : waiting ? "wait-title" : "new-title"
        }
      >
        {waiting ? (
          <div className="iv-sheet iv-wait">
            <button
              className="ib sl iv-x"
              type="button"
              aria-label="Close"
              onClick={close}
            >
              <Ic id="i-x" />
            </button>
            <div className="nv-center" role="status" aria-live="polite">
              <Loader />
              <h2 id="wait-title">Waiting for your passkey</h2>
              <p>
                Use your fingerprint or face on this device to create the
                invoice for{" "}
                <b>
                  {stroops !== null ? formatUsdc(stroops) : draft.amount} USDC
                  to {draft.client.trim()}
                </b>
                . Your passkey signs it, so your client knows it is really from
                you and the payment can only go to your wallet.
              </p>
              <p className="nv-fine center">{busy}</p>
            </div>
          </div>
        ) : ready ? (
          <div className="iv-sheet iv-ready">
            <div className="nv-center">
              <span className="done-shape" aria-hidden="true">
                <Ic id="i-check" />
              </span>
              <h2 id="ready-title">Pay link ready</h2>
              <p>
                <b>{ready.amount} USDC</b> to {ready.client}, due{" "}
                {shortDay(ready.dueOn)}. Send this link to your client.
              </p>
            </div>
            <div className="link-card">
              <span className="lk-ic">
                <Ic id="i-link" />
              </span>
              <span className="lk-url num">{ready.link}</span>
            </div>
            <div className={canShare ? "nv-btns two" : "nv-btns"}>
              <button
                className="btn btn-outline sl"
                type="button"
                onClick={() => copy(ready)}
              >
                <Ic id="i-copy" />
                {copied === "Link copied." ? "Copied" : "Copy link"}
              </button>
              {canShare && (
                <button
                  className="btn btn-green sl"
                  type="button"
                  onClick={() => share(ready)}
                >
                  <Ic id="i-share" />
                  Share
                </button>
              )}
            </div>
            {copied && (
              <p className="nv-fine center" role="status">
                {copied}
              </p>
            )}
            <p className="nv-fine center">
              Your client opens the link and pays this exact amount in USDC.
            </p>
            <button
              className="btn btn-text sl nv-done"
              type="button"
              onClick={close}
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <div
              className="iv-sheet"
              // Bubble, not capture: set in the capture step, the waiting stage replaced the form before its own submit
              // handler ran, so nothing was sent and the browser cancelled the submission ("form is not connected", 1 Dec).
              onSubmit={() => {
                // A pay link from an earlier opening is never shown for this one.
                announceOpened(null);
                opened.draftOf = draft.account;
                setSent(true);
              }}
            >
              <button
                className="ib sl iv-x"
                type="button"
                aria-label="Close"
                onClick={close}
              >
                <Ic id="i-x" />
              </button>
              {children}
            </div>
            {busy && <p className="small muted iv-sheet-note">{busy}</p>}
            {notice && (
              <p className={`${noticeClass} iv-sheet-note`}>{notice}</p>
            )}
          </>
        )}
      </Sheet>
    </>
  );
}
