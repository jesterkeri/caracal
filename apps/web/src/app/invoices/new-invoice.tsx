"use client";

// The "New invoice" button and its sheet (design/site/invoices.html #sheet-new), with the mock's Due chooser, Save draft and
// its "Pay link ready" stage (Joshua, 1 Dec). The form, its fields and its submit handler are the page's own and arrive as
// `children`; this holds whether the sheet is open, which stage it shows, the chosen due period and the draft. The sheet
// stays open while the passkey and the network answer and shows the page's busy line and notice. An invoice opened on
// chain turns it to "Pay link ready" with the link to copy or share; any other outcome leaves the form, its message and
// the details in it. Its own components so the page's hooks stay as they are (the page tests fake them by position).

import { useEffect, useState, type ReactNode } from "react";
import { Ic } from "@/components/design/parts";
import { Sheet } from "@/components/ui";
import { lagosToday } from "@/lib/money/derive";
import { shortDay } from "@/lib/money/format";

const DUE_CHOICES = [7, 14, 30] as const;
type DueDays = (typeof DUE_CHOICES)[number];

/** The due period chosen in the sheet, read by the page when it saves the invoice's details. */
let dueDays: DueDays = 14;
const dueListeners = new Set<(d: DueDays) => void>();
function setDueDays(d: DueDays) {
  dueDays = d;
  dueListeners.forEach((f) => f(d));
}

/** "YYYY-MM-DD", `days` after today in Lagos. */
function dayAfter(days: number): string {
  const t = new Date(`${lagosToday()}T00:00:00Z`).getTime() + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** The due date to save with an invoice opened now. */
export function chosenDueOn(): string {
  return dayAfter(dueDays);
}

/** What the page tells the sheet once an invoice is on chain: shown on "Pay link ready". */
export type Opened = { link: string; amount: string; client: string; dueOn: string };
const opened: { last: Opened | null } = { last: null };
export function announceOpened(o: Opened | null) {
  opened.last = o;
}

/** The mock's Due row: 7, 14 or 30 days, and the date that makes. */
export function DueRow() {
  const [d, setD] = useState<DueDays>(dueDays);
  useEffect(() => {
    dueListeners.add(setD);
    return () => void dueListeners.delete(setD);
  }, []);
  return (
    <div className="tf tf-due">
      <span className="tf-k" id="due-l">
        Due
      </span>
      <span className="tf-v num">{shortDay(dayAfter(d))}</span>
      <div className="due" role="radiogroup" aria-labelledby="due-l">
        {DUE_CHOICES.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={d === n} className="dchip sl" onClick={() => setDueDays(n)}>
            {n} days
          </button>
        ))}
      </div>
    </div>
  );
}

type Draft = { amount: string; client: string; description: string; due: DueDays };
const draftKey = (account: string) => `caracal.invoiceDraft.${account}`;

function readDraft(account: string): Draft | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(draftKey(account)) ?? "null") as Partial<Draft> | null;
    if (!v || typeof v !== "object") return null;
    const text = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : "");
    return { amount: text(v.amount, 40), client: text(v.client, 120), description: text(v.description, 500), due: DUE_CHOICES.includes(v.due as DueDays) ? (v.due as DueDays) : 14 };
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
export type DraftFields = { account: string; amount: string; client: string; description: string; restore: (d: { amount: string; client: string; description: string }) => void };

/** "Save draft": keeps what is typed in this browser for this account, for the next New invoice. Nothing goes on chain. */
export function SaveDraft({ f, onSaved }: { f: DraftFields; onSaved?: () => void }) {
  const [said, setSaid] = useState<string | null>(null);
  const save = () => {
    try {
      window.localStorage.setItem(draftKey(f.account), JSON.stringify({ amount: f.amount, client: f.client, description: f.description, due: dueDays }));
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

export function NewInvoice({ busy, notice, noticeClass, tone, draft, children }: { busy: string | null; notice: string | null; noticeClass: string; tone: string; draft: DraftFields; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Set when this sheet's form is sent: the first answer after it decides the stage.
  const [sent, setSent] = useState(false);
  const [ready, setReady] = useState<Opened | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Home's Receive money links here as /invoices#new: the sheet opens on arrival.
  useEffect(() => {
    queueMicrotask(() => window.location.hash === "#new" && setOpen(true));
  }, []);
  if (sent && busy === null && notice !== null) {
    setSent(false);
    if (tone === "good" && opened.last) {
      setReady(opened.last);
      forgetDraft(draft.account);
    }
  }
  const start = () => {
    // An empty form takes this account's draft back, if one was saved.
    if (!draft.amount && !draft.client && !draft.description) {
      const d = readDraft(draft.account);
      if (d) {
        draft.restore(d);
        setDueDays(d.due);
      }
    }
    setReady(null);
    setCopied(null);
    setOpen(true);
  };
  const close = () => {
    setSent(false);
    setReady(null);
    setCopied(null);
    setOpen(false);
  };
  const copy = (link: string) => {
    const failed = () => setCopied("Could not copy. Select the link above instead.");
    try {
      const p = navigator.clipboard?.writeText(link);
      if (!p) return failed();
      p.then(() => setCopied("Link copied."), failed);
    } catch {
      failed();
    }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <>
      <button className="btn btn-green sl iv-new" type="button" onClick={start}>
        <Ic id="i-plus" />
        New invoice
      </button>
      <Sheet open={open} onClose={close} labelledBy={ready ? "ready-title" : "new-title"}>
        {ready ? (
          <div className="iv-sheet iv-ready">
            <div className="nv-center">
              <span className="done-shape" aria-hidden="true">
                <Ic id="i-check" />
              </span>
              <h2 id="ready-title">Pay link ready</h2>
              <p>
                <b>{ready.amount} USDC</b> to {ready.client}, due {shortDay(ready.dueOn)}. Send this link to your client.
              </p>
            </div>
            <div className="link-card">
              <span className="lk-ic">
                <Ic id="i-link" />
              </span>
              <span className="lk-url num">{ready.link}</span>
            </div>
            <div className={canShare ? "nv-btns two" : "nv-btns"}>
              <button className="btn btn-outline sl" type="button" onClick={() => copy(ready.link)}>
                <Ic id="i-copy" />
                {copied === "Link copied." ? "Copied" : "Copy link"}
              </button>
              {canShare && (
                <button className="btn btn-green sl" type="button" onClick={() => void navigator.share({ title: "Caracal invoice", url: ready.link }).catch(() => {})}>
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
            <p className="nv-fine center">Your client opens the link and pays this exact amount in USDC.</p>
            <button className="btn btn-text sl nv-done" type="button" onClick={close}>
              Done
            </button>
          </div>
        ) : (
          <>
            <div
              className="iv-sheet"
              onSubmitCapture={() => {
                // A pay link from an earlier opening is never shown for this one.
                announceOpened(null);
                setSent(true);
              }}
            >
              <button className="ib sl iv-x" type="button" aria-label="Close" onClick={close}>
                <Ic id="i-x" />
              </button>
              {children}
            </div>
            {busy && <p className="small muted iv-sheet-note">{busy}</p>}
            {notice && <p className={`${noticeClass} iv-sheet-note`}>{notice}</p>}
          </>
        )}
      </Sheet>
    </>
  );
}
