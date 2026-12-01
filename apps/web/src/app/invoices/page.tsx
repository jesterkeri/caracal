"use client";

import { useEffect, useState } from "react";
import { followAccount, readSignInState, type SignInState } from "@/lib/auth/account";
import { browserStore, mayRestoreWallet } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { HTTPS_RPC_REQUIRED, getKit } from "@/lib/stellar/kit";
import { splitAddressFor } from "@/lib/stellar/split-address";
import { NETWORK, explorerLink } from "@/lib/stellar/config";
import { credentialInKitError, walletAddressFor, walletStatus, type LedgerReader } from "@/lib/stellar/wallet-lookup";
import { formatUsdc, parseUsdc } from "@/lib/invoices/amount";
import { attemptIn, beginAttempt, cancelSlot, endAttempt, isLedger, refusedText } from "@/lib/invoices/attempt";
import { browserLocks, type Locks } from "@/lib/auth/creation-lock";
import { confirmedOf, payKey, updateConfirmed, type Confirmed } from "@/lib/invoices/confirmed";
import { OPENING_LEDGERS, bounded, cancelInvoice, createInvoice, isCaracalSplit, latestLedger, readConfig, readInvoiceAt, type WriteOutcome } from "@/lib/invoices/chain";
import { checkDetails, deleteDetails, listDetails, saveDetails, type Db } from "@/lib/invoices/details";
import { newInvoiceRef, payPath } from "@/lib/invoices/ref";
import "@/styles/design/profile.css";
import "@/styles/design/invoices.css";
import "@/styles/design/bridge-money.css";
import "./invoices.css";
import { Ic } from "@/components/design/parts";
import { DueRow, NewInvoice, SaveDraft, announceOpened, chosenDueOn, dueStillOk } from "./new-invoice";
import { shortDay } from "@/lib/money/format";
import { lagosToday } from "@/lib/money/derive";
import { CARACAL_ART } from "@/components/design/caracal-art";
import { cannotOpenAnyMore, loadRows, statusText, type Row } from "@/lib/invoices/rows";

/** `account` is the signed-in account the page loaded for: the details it saves go into that account's rows only. */
/**
 * A row as shown: `stillOpening` marks one not on chain whose opening answer was lost a moment ago;
 * `ahead` marks one whose opening or cancelling this browser saw confirmed, which the read has not caught up with.
 */
type ShownRow = Row & { stillOpening?: boolean; startedRecently?: boolean; ahead?: Confirmed; mayOpen?: boolean; cancelling?: number };
type Ready = { account: string; wallet: string; split: string; rows: ShownRow[] };
type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string; signOut?: boolean }
  | { kind: "no-wallet" }
  | { kind: "no-split"; split: string }
  | ({ kind: "ready" } & Ready);

const db = () => supabaseBrowser() as unknown as Db;

/**
 * How long after a lost answer an invoice opening may still land. The relay builds each transaction with a
 * 25 s time bound (TX_TIMEOUT_S) within 60 s of receiving it, so one that has not landed by then never will;
 * this leaves a wide margin, like the wallet page's 3 minutes for a creation.
 */
const OPENING_SETTLE_MS = 3 * 60_000;
const OPENING_UNKNOWN_KEY = "caracal.invoiceOpeningUnknown";
/** Invoice ids whose opening answer was lost, and when: kept in this tab, and in localStorage across a reload. */
const openingUnknown = new Map<string, number>();

/** A key no invoice ref can be: it stands for a whole openings record that could not be read (Codex invoices R10 #1). */
const UNREADABLE_OPENING = "(unreadable record)";

type Openings = { kind: "ok"; map: Record<string, number>; damaged: string[] } | { kind: "damaged" } | { kind: "blocked" };

/**
 * The saved openings as they are (Codex invoices R10 #1: what cannot be read is never "no opening"). "ok": each entry's
 * stamp (no record at all is an empty map), with the entries whose stamp is not a number listed in `damaged`;
 * "damaged": a value that is not a JSON object; "blocked": storage could not be read.
 */
function readOpenings(): Openings {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(OPENING_UNKNOWN_KEY);
  } catch {
    return { kind: "blocked" };
  }
  if (raw === null) return { kind: "ok", map: {}, damaged: [] };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { kind: "damaged" };
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { kind: "damaged" };
  const entries = Object.entries(v as Record<string, unknown>);
  const isStamp = (t: unknown): t is number => typeof t === "number" && !Number.isNaN(t);
  return {
    kind: "ok",
    // Object.fromEntries defines own properties, so a "__proto__" key stays a plain entry.
    map: Object.fromEntries(entries.filter((e): e is [string, number] => isStamp(e[1]))),
    damaged: entries.filter(([, t]) => !isStamp(t)).map(([k]) => k),
  };
}

/**
 * The record to write back, with what could not be read turned into a hold from `now`: a damaged value becomes one
 * UNREADABLE_OPENING entry, an entry without a usable stamp gets `now`. Each then holds Create for OPENING_SETTLE_MS,
 * like an opening whose answer was lost, and is dropped after it, rather than reading as no opening or holding Create
 * for ever. Throws when storage cannot be read.
 */
function openingsHeld(now: number): Record<string, number> {
  const o = readOpenings();
  if (o.kind === "blocked") throw new Error("the openings record cannot be read");
  if (o.kind === "damaged") return { [UNREADABLE_OPENING]: now };
  return { ...o.map, ...Object.fromEntries(o.damaged.map((k) => [k, now])) };
}

/**
 * Writes `ref` at `at` into the saved openings (old entries dropped so the record stays small), over `base` when the
 * caller already read the record under the lock. Throws when storage refuses.
 */
function writeOpening(ref: string, at: number, base?: Record<string, number>): void {
  const kept = Object.entries(base ?? openingsHeld(at)).filter(([, t]) => at - t < OPENING_SETTLE_MS);
  window.localStorage.setItem(OPENING_UNKNOWN_KEY, JSON.stringify({ ...Object.fromEntries(kept), [ref]: at }));
}

/**
 * Changes the saved openings, only ever under the Web Lock that guards them (OPENING_UNKNOWN_KEY), so a write from one
 * tab (reading the record, then writing it whole) never drops a reservation another tab made in between (Codex invoices
 * R9, R10 #2). Another tab holds the lock only for a few storage calls, so it is tried for about a second; if it is not
 * granted, or the browser has no Web Locks, nothing is written: the record keeps what it held, which can only hold
 * Create longer (OPENING_SETTLE_MS at most), never let a second opening through. Storage that refuses is ignored here:
 * a reservation is only ever made by reserveOpening, which checks that it was kept.
 */
function changeOpenings(change: () => void): void {
  const locks = browserLocks();
  if (!locks || typeof locks.request !== "function") return;
  void (async () => {
    for (let i = 0; i < 40; i++) {
      let ran = false;
      try {
        await locks.request(OPENING_UNKNOWN_KEY, { ifAvailable: true }, async (lock) => {
          if (!lock) return;
          ran = true;
          try {
            change();
          } catch {
            // storage blocked: nothing was saved there
          }
        });
      } catch {
        return;
      }
      if (ran) return;
      await new Promise((r) => setTimeout(r, 25));
    }
  })();
}

/**
 * Records that this opening may still land, in this tab and in localStorage. A write still waiting for the lock when a
 * newer one (or forgetOpening) has been made in this tab writes nothing, so it never brings back a record that was let go.
 */
function rememberUnknownOpening(ref: string): void {
  const at = Date.now();
  openingUnknown.set(ref, at);
  changeOpenings(() => {
    if (openingUnknown.get(ref) === at) writeOpening(ref, at);
  });
}

/**
 * Reservations this tab made that another tab let go as expired (by its clock) before this one sent anything: such an
 * opening is never sent (Codex invoices R11 #2).
 */
const lostOpenings = new Set<string>();

/**
 * The heartbeat of an opening still being prepared: renews its stamp only while its reservation is still in the record.
 * One that is gone was let go by another tab, which may be opening its own invoice now, so it is not written back, and
 * this tab's opening is not sent (holdForSend).
 */
function renewOpening(ref: string): void {
  changeOpenings(() => {
    if (lostOpenings.has(ref) || !openingUnknown.has(ref)) return;
    const o = readOpenings();
    if (o.kind !== "ok") return;
    if (!Object.hasOwn(o.map, ref)) {
      lostOpenings.add(ref);
      return;
    }
    const at = Date.now();
    openingUnknown.set(ref, at);
    writeOpening(ref, at, o.map);
  });
}

/**
 * The last ledger each opening that is being sent, or whose answer was lost, can land at: { ref: opens_by_ledger }, kept
 * beside the openings record and under its lock. Unlike the openings' stamps, it does not depend on the device clock:
 * until the network is past that ledger, Create is held in every tab of this browser (Codex invoices R11 #2).
 */
const OPENING_BY_KEY = "caracal.invoiceOpeningBy";

/** The entry that stands in for a damaged ledgers record: a hold by ledger, like any other entry (Codex invoices R12 #1). */
const DAMAGED_OPENINGS = "(damaged record)";
/**
 * How far past the ledger read for a send a damaged ledgers record holds Create: twice an opening's own window, as an
 * opening in it may have read its ledger a little after this tab read `tip`.
 */
const DAMAGED_HOLD_LEDGERS = 2 * OPENING_LEDGERS;

/**
 * The saved last ledgers: the map; "damaged" for a value that is not an object of ledgers (whole numbers 1 to 2^32 - 1);
 * null when storage cannot be read. Neither is ever read as none.
 */
function readOpeningsBy(): Record<string, number> | "damaged" | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(OPENING_BY_KEY);
  } catch {
    return null;
  }
  if (raw === null) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return "damaged";
    const entries = Object.entries(v as Record<string, unknown>);
    // A ledger the network can never reach (beyond u32) would hold Create for ever, so it is damaged too (adversary i44).
    if (entries.some(([, b]) => !isLedger(b))) return "damaged";
    return Object.fromEntries(entries as [string, number][]);
  } catch {
    return "damaged";
  }
}

/**
 * The highest last ledger any opening from this browser was ever recorded with. It only grows (forgetting an opening
 * leaves it), and it is written before an opening's own entry, so every recorded opening's last ledger is at or below it.
 * A damaged ledgers record is then held at least to it, so an RPC that reads behind the network cannot end that hold
 * while an earlier opening can still land (Codex release R1 #1). Missing: no opening of this build was recorded (each
 * writes it first). "damaged" or null (unreadable): it cannot be told.
 */
const OPENING_HIGH_KEY = "caracal.invoiceOpeningHigh";

function readOpeningHigh(): number | "damaged" | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(OPENING_HIGH_KEY);
  } catch {
    return null;
  }
  if (raw === null) return 0;
  try {
    const v: unknown = JSON.parse(raw);
    return isLedger(v) ? v : "damaged";
  } catch {
    return "damaged";
  }
}

type SendHold = { ok: true } | { ok: false; why: "lost" | "pending" | "busy" | "storage" | "unreadable" };

/**
 * Just before an opening is sent, under the openings' lock (tried for about a second): its reservation must still be in
 * the record, since another tab that took it as expired by its clock may be opening its own invoice now; no other
 * opening this browser is sending may still land at `tip` (by its recorded last ledger, not the clock); and `ref`'s own
 * last ledger is then recorded and read back. Anything that cannot be read, or kept, refuses: nothing is sent.
 */
async function holdForSend(ref: string, opensBy: number, tip: number, locks: Locks | undefined = browserLocks()): Promise<SendHold> {
  if (!locks || typeof locks.request !== "function") return { ok: false, why: "busy" };
  for (let i = 0; i < 40; i++) {
    let out: SendHold | null = null;
    try {
      await locks.request(OPENING_UNKNOWN_KEY, { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        const o = readOpenings();
        const by = readOpeningsBy();
        if (o.kind !== "ok" || by === null) return void (out = { ok: false, why: "unreadable" });
        const high = readOpeningHigh();
        if (high === null || high === "damaged") return void (out = { ok: false, why: "unreadable" });
        if (by === "damaged") {
          // What it held cannot be told. Kept as it was, it would hold Create for ever (adversary i43); a hold by the
          // device clock would end early when the clock jumps (Codex invoices R12 #1). So it is replaced by one hold
          // by ledger, from the network's ledger read for this send: no opening recorded in it can land after
          // DAMAGED_HOLD_LEDGERS past that, as each could land for OPENING_LEDGERS past a ledger read about then.
          // Only that one write is made, and it is read back; nothing is sent this time either way.
          // Never shorter than the highest last ledger ever recorded here, whatever ledger this read reports.
          const held = { [DAMAGED_OPENINGS]: Math.max(tip + DAMAGED_HOLD_LEDGERS, high) };
          try {
            window.localStorage.setItem(OPENING_BY_KEY, JSON.stringify(held));
          } catch {
            // not kept: the damaged record stays, and still holds Create
          }
          return void (out = { ok: false, why: "unreadable" });
        }
        if (lostOpenings.has(ref) || !Object.hasOwn(o.map, ref)) {
          lostOpenings.add(ref);
          return void (out = { ok: false, why: "lost" });
        }
        if (Object.entries(by).some(([other, b]) => other !== ref && b >= tip)) return void (out = { ok: false, why: "pending" });
        const kept = { ...Object.fromEntries(Object.entries(by).filter(([, b]) => b >= tip)), [ref]: opensBy };
        try {
          if (opensBy > high) {
            window.localStorage.setItem(OPENING_HIGH_KEY, JSON.stringify(opensBy));
            if (readOpeningHigh() !== opensBy) return void (out = { ok: false, why: "storage" });
          }
          window.localStorage.setItem(OPENING_BY_KEY, JSON.stringify(kept));
        } catch {
          return void (out = { ok: false, why: "storage" });
        }
        const back = readOpeningsBy();
        out = back !== null && back !== "damaged" && back[ref] === opensBy ? { ok: true } : { ok: false, why: "storage" };
      });
    } catch {
      return { ok: false, why: "busy" };
    }
    if (out !== null) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  return { ok: false, why: "busy" };
}

const SEND_HOLD_REFUSED: Record<Exclude<SendHold, { ok: true }>["why"], string> = {
  lost: "Another tab of this browser took this opening as finished and may be opening an invoice now, so nothing was opened. Reload this page and check the list before opening another.",
  pending: "An earlier invoice's opening may still go through, so nothing was opened. Reload this page in a few minutes and check the list before opening another.",
  busy: "Another tab of this browser is opening an invoice at this moment, so nothing was opened. Wait a moment, then check the list before opening another.",
  storage: "This browser would not let Caracal keep a record of the opening, so nothing was opened. Allow this site to store data, then try again.",
  unreadable: "Caracal could not read this browser's record of invoices being opened, so nothing was opened. Reload this page in a few minutes and check the list before opening another.",
};

/** An opening whose outcome is known (on chain, or proven not sent): it no longer holds back "Remove this entry". */
function forgetOpening(ref: string) {
  openingUnknown.delete(ref);
  changeOpenings(() => {
    // Recorded again in this tab since: that record stands.
    if (openingUnknown.has(ref)) return;
    const by = readOpeningsBy();
    if (by !== null && by !== "damaged" && Object.hasOwn(by, ref)) {
      delete by[ref];
      window.localStorage.setItem(OPENING_BY_KEY, JSON.stringify(by));
    }
    const saved = openingsHeld(Date.now());
    if (!Object.hasOwn(saved, ref)) return;
    delete saved[ref];
    window.localStorage.setItem(OPENING_UNKNOWN_KEY, JSON.stringify(saved));
  });
}

type Reserved = { ok: true } | { ok: false; why: "held" | "busy" | "unsupported" | "storage" | "unreadable" };

/**
 * Reserves a new opening `ref` before anything slow is done or sent (Codex invoices R9): under the Web Lock that
 * guards the saved openings, Create is refused when an earlier opening may still land (openingMayStillLand, which
 * reads the record every tab writes), and otherwise `ref` is written there and read back. Two tabs pressing at once
 * cannot both pass the check: the second finds the lock held ("busy") or, after it, the first one's record ("held").
 * Nothing is sent from a browser without Web Locks ("unsupported") or whose storage does not keep the record
 * ("storage"): without it, a reload or another tab could open a second invoice while this one may still land.
 * A record that cannot be read ("unreadable") is never taken as no record, which would let this one overwrite a pending
 * opening's: storage that cannot be read is left as it is; a damaged record, or entry, becomes a hold from now
 * (openingsHeld) (Codex invoices R10 #1).
 */
async function reserveOpening(rows: readonly ShownRow[], ref: string, locks: Locks | undefined = browserLocks()): Promise<Reserved> {
  if (!locks || typeof locks.request !== "function") return { ok: false, why: "unsupported" };
  let out: Reserved = { ok: false, why: "busy" };
  try {
    await locks.request(OPENING_UNKNOWN_KEY, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      const o = readOpenings();
      if (o.kind !== "ok" || o.damaged.length > 0) {
        if (o.kind !== "blocked") {
          try {
            window.localStorage.setItem(OPENING_UNKNOWN_KEY, JSON.stringify(openingsHeld(Date.now())));
          } catch {
            // not kept: the damaged record stays, and still holds Create
          }
        }
        out = { ok: false, why: "unreadable" };
        return;
      }
      // The record read once above decides, and is what is written over: a later read that failed would read as no
      // opening (Codex invoices R11 #1).
      if (openingMayStillLand(rows, o.map)) {
        out = { ok: false, why: "held" };
        return;
      }
      const at = Date.now();
      try {
        writeOpening(ref, at, o.map);
      } catch {
        out = { ok: false, why: "storage" };
        return;
      }
      const back = readOpenings();
      if (back.kind !== "ok" || !Object.hasOwn(back.map, ref) || back.map[ref] !== at) {
        out = { ok: false, why: "storage" };
        return;
      }
      openingUnknown.set(ref, at);
      out = { ok: true };
    });
  } catch {
    return { ok: false, why: "unsupported" };
  }
  return out;
}

const RESERVE_REFUSED: Record<Exclude<Reserved, { ok: true }>["why"], string> = {
  held: "",
  busy: "Another tab of this browser is opening an invoice at this moment, so nothing was opened. Wait a moment, then check the list before opening another.",
  unsupported: "This browser cannot keep two of its tabs from opening invoices at the same moment, so nothing was opened. Use an up-to-date browser.",
  storage:
    "This browser would not let Caracal keep a record of the opening, so nothing was opened: without it, a reload or another tab could open a second invoice while this one may still go through. Allow this site to store data, then try again.",
  unreadable:
    "Caracal could not read this browser's record of invoices being opened, so nothing was opened: an earlier one may still go through. Reload this page in a few minutes and check the list before opening another. Allow this site to store data if it is blocked.",
};

/**
 * Cancellations whose answer was lost: the last ledger each can land at, in localStorage (src/lib/invoices/attempt.ts
 * cancelSlot: caracal.invoiceCancelPending, { ref: cancelBy }, with each attempt's own id beside it), so a reload
 * keeps it. Until the invoice reads cancelled or paid, or open at a ledger past that one, its row says the
 * cancellation may still go through and offers neither its pay link nor Cancel (Codex invoices R3 #2). A
 * cancellation is begun under the Web Lock that guards those records, only when none is recorded for the invoice,
 * and nothing is sent when storage will not keep it; a record is removed only by its own attempt, or once a read
 * settles that exact attempt (Codex invoices R4).
 */
function cancelPendingOf(ref: string): number | null {
  const a = attemptIn(cancelSlot(ref));
  return a === null || settledCancels.has(settledKey(ref, a)) ? null : a.by;
}

/**
 * Cancellation attempts a list read has settled (adversary i20). Removing the record takes the Web Lock, which a
 * browser grants in a later task, so the row was drawn while the record was still there and held as "Cancelling"
 * with nothing to draw it again. An attempt settled here is no longer held, even before its record is gone; a
 * cancellation recorded since has its own id and is held.
 */
const settledCancels = new Set<string>();
/**
 * Keyed by the invoice, the attempt's id and its last ledger: a record an earlier version wrote has no id and is
 * named by its ledger alone, so two invoices it cancelled with the same last ledger share an id (adversary i22).
 */
const settledKey = (ref: string, a: { id: string; by: number }) => JSON.stringify([ref, a.id, a.by]);

/** Whether this browser saw the invoice paid or cancelled: its own confirmed cancellation, or the shared final record. */
function finalSeen(split: string, ref: string): "paid" | "cancelled" | null {
  if (confirmedOf(ref) === "cancelled") return "cancelled";
  const kept = confirmedOf(payKey(split, ref));
  return kept === "paid" || kept === "cancelled" ? kept : null;
}

const FINAL_TEXT = {
  paid: "This invoice is paid. There is nothing left to share or cancel.",
  cancelled: "This invoice was cancelled. Its pay link no longer works.",
} as const;

/** Why an invoice's link must not be handed over now, or null: read at the press by Copy and Share everywhere. */
function heldBack(split: string, ref: string): string | null {
  const seen = finalSeen(split, ref);
  if (seen !== null) return FINAL_TEXT[seen];
  const by = cancelPendingOf(ref);
  return by !== null ? CANCELLING_TEXT(by) : null;
}

const CANCELLING_TEXT = (by: number) =>
  `Cancelling: Caracal could not confirm the cancellation, and it may still go through until the network passes ledger ${by} (about 5 minutes after it was sent). Do not share its pay link meanwhile: it may stop working. Reload the page in a few minutes.`;

/**
 * A cancellation this browser saw land, kept for this page (under the bare ref) and for the pay page (the shared
 * pay:<split>:<ref> record), so a pay link opened here next does not offer Pay on a lagging read (Codex invoices R8 #2).
 * True only when both were kept.
 */
async function keepCancelled(split: string, ref: string): Promise<boolean> {
  return (await updateConfirmed(ref, "cancelled")) && (await updateConfirmed(payKey(split, ref), "cancelled"));
}

/** Set while an opening is being prepared: a second press in the same task (before the busy state is drawn) is ignored (Codex invoices R8). */
let creating = false;

/** The row as shown: a confirmed outcome the read has not caught up with is shown as confirmed, and dropped once it has. */
function shown(r: Row): ShownRow {
  // Paid and cancelled are final on chain. This browser keeps either once it has read it (here or on the pay page, the
  // shared pay:<split>:<ref> record), and a later read from a node still behind that shows it open is not believed
  // (adversary i29, as the pay page does since i27 and i28).
  const finalChain = typeof r.chain === "object" && r.chain !== null ? r.chain : null;
  if (finalChain && finalChain.status !== "open") void updateConfirmed(payKey(r.split, r.invoice_ref), finalChain.status).catch(() => {});
  const final = finalChain?.status === "open" ? confirmedOf(payKey(r.split, r.invoice_ref)) : null;
  const pendingCancel = attemptIn(cancelSlot(r.invoice_ref));
  if (pendingCancel !== null && typeof r.chain === "object" && r.chain !== null) {
    // Settled once the invoice reads cancelled or paid (a paid invoice cannot be cancelled), or open past cancelBy:
    // that attempt's record goes, never one recorded since (heldNow still holds the row for a newer one).
    if (r.chain.status === "cancelled") {
      // The read shows the cancellation landed. Its record is the fallback that holds the row if a later read (after a
      // reload) comes from a node still behind, so it goes only once the terminal "cancelled" confirmation is stored;
      // if this browser refuses that write, the record stays and keeps holding the row (Codex invoices R7).
      const ref = r.invoice_ref;
      const attempt = pendingCancel;
      void keepCancelled(r.split, ref).then(
        (kept) => {
          if (!kept) return;
          settledCancels.add(settledKey(ref, attempt));
          return endAttempt(cancelSlot(ref), attempt.id, undefined, attempt.by);
        },
        () => {},
      );
    } else if (r.chain.status === "paid") {
      // Paid instead (the cancellation lost): the record goes only once the shared "paid" record is stored, so a
      // reload whose node is still behind keeps holding the row if this browser refuses that write (Codex invoices R8 #1).
      const ref = r.invoice_ref;
      const attempt = pendingCancel;
      void updateConfirmed(payKey(r.split, ref), "paid").then(
        (kept) => {
          if (!kept) return;
          settledCancels.add(settledKey(ref, attempt));
          return endAttempt(cancelSlot(ref), attempt.id, undefined, attempt.by);
        },
        () => {},
      );
    } else if (typeof r.readAt === "number" && r.readAt > pendingCancel.by) {
      settledCancels.add(settledKey(r.invoice_ref, pendingCancel));
      void endAttempt(cancelSlot(r.invoice_ref), pendingCancel.id, undefined, pendingCancel.by);
    } else if (final !== "paid" && !settledCancels.has(settledKey(r.invoice_ref, pendingCancel))) return { ...r, cancelling: pendingCancel.by };
  }
  if (finalChain && final === "paid") return { ...r, chain: { ...finalChain, status: "paid" } };
  if (final === "cancelled") return { ...r, ahead: "cancelled" };
  const done = confirmedOf(r.invoice_ref);
  const chain = typeof r.chain === "object" && r.chain !== null ? r.chain : null;
  if (done === "opened") {
    if (r.chain === null) return { ...r, ahead: "opened" };
    if (chain) void updateConfirmed(r.invoice_ref, null, "opened");
  } else if (done === "cancelled") {
    // Never dropped: the next read may come from a node still behind (Codex invoices R6, confirmed.ts).
    if (chain?.status === "open") return { ...r, ahead: "cancelled" };
  }
  if (r.chain !== null) return r;
  if (mayStillOpen(r.invoice_ref)) return { ...r, stillOpening: true };
  if (startedRecently(r.created_at)) return { ...r, startedRecently: true };
  // Removable only once the network has read it as missing after the last ledger its opening could land at.
  return cannotOpenAnyMore(r) ? r : { ...r, mayOpen: true };
}

/**
 * The row as drawn now: a cancellation recorded in this browser since the list was read (this page, when the list
 * read after a lost answer failed, or another tab) holds the row too. Reads only, so it is safe while rendering
 * (adversary i16); shown() settles the record at the next list read.
 */
function heldNow(r: ShownRow): ShownRow {
  if (r.ahead || r.cancelling !== undefined || typeof r.chain !== "object" || r.chain === null || r.chain.status !== "open") return r;
  // Seen paid or cancelled since the list was read (here or on this browser's pay page): final (adversary i29).
  const final = confirmedOf(payKey(r.split, r.invoice_ref));
  if (final === "paid") return { ...r, chain: { ...r.chain, status: "paid" } };
  if (final === "cancelled") return { ...r, ahead: "cancelled" };
  // A cancellation confirmed since the list was read (its list read may have failed) holds it too (adversary i17).
  if (confirmedOf(r.invoice_ref) === "cancelled") return { ...r, ahead: "cancelled" };
  const cancelBy = cancelPendingOf(r.invoice_ref);
  return cancelBy === null ? r : { ...r, cancelling: cancelBy };
}

const MAY_OPEN =
  "Not on chain yet, and Caracal cannot show yet that its opening can no longer land (the network has not been read past its last ledger), so it may still appear: reload the page in a few minutes before removing it.";

/**
 * How long after its details were saved an opening may still land, whichever device started it. The details are
 * saved (with the server's created_at) before anything is sent; then come the passkey prompt (the kit's WebAuthn
 * timeout, 1 minute), the send (SEND_TIMEOUT_MS, 5 minutes, after which the relay's own 60 s send deadline and
 * the transaction's validity still apply). 15 minutes is well past that. Another device has no record in this
 * browser (mayStillOpen), so without this its row read "the opening did not finish" and offered Remove while the
 * opening could still land (adversary i12).
 */
const STARTED_RECENTLY_MS = 15 * 60_000;

/** Whether the details were saved within STARTED_RECENTLY_MS of now (either way, so a clock a little off still counts). */
function startedRecently(createdAt: string): boolean {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && Math.abs(Date.now() - at) < STARTED_RECENTLY_MS;
}

const STARTED_RECENTLY =
  "Not on chain yet. It was started in the last few minutes, here or on another device, so it may still appear: reload the page in a few minutes before removing it.";

const AHEAD_TEXT: Record<Confirmed, string> = {
  opened: "Opened. The network has not shown it yet: reload the page in a minute to see its pay link.",
  cancelled: "Cancelled. The network has not shown it yet: reload the page in a minute.",
};

/** How often an opening on its way renews its record, so a page that goes away mid-send leaves a recent one. */
const OPENING_HEARTBEAT_MS = 10_000;

/**
 * Whether an invoice that is not on chain may still appear: its opening's answer was lost less than OPENING_SETTLE_MS
 * ago. `saved`: the record as the caller read it; without it, it is read here (for drawing a row).
 */
function mayStillOpen(ref: string, saved?: Record<string, number>): boolean {
  let at = openingUnknown.get(ref);
  if (at === undefined) {
    if (saved) at = Object.hasOwn(saved, ref) ? saved[ref] : undefined;
    else {
      const o = readOpenings();
      if (o.kind === "ok" && Object.hasOwn(o.map, ref)) at = o.map[ref];
    }
  }
  if (at === undefined) return false;
  const now = Date.now();
  if (at > now) {
    // Stamped in the future (the clock was ahead, then set back): recorded again as now, so the
    // wait is the full 3 minutes from here, not as long as the clock was off (as the wallet page, r4l).
    rememberUnknownOpening(ref);
    return true;
  }
  return now - at < OPENING_SETTLE_MS;
}

/**
 * Whether an earlier opening may still land: an entry in the list is not on chain and not yet proven unable to open,
 * or this browser recorded one (its answer was lost, or the page sending it went away) less than OPENING_SETTLE_MS
 * ago, in this tab or another (localStorage), that the list does not show on chain.
 * Create waits for it, since each press makes a fresh ref the contract cannot see as a repeat (adversary i32).
 */
function openingMayStillLand(rows: readonly ShownRow[], snapshot?: Record<string, number>): boolean {
  // An entry the network has not shown, and has not yet read past the last ledger its opening could land at, may
  // still open: from this browser or any other device, whatever this browser's storage kept (adversary i33).
  // One this browser saw confirmed as opened has landed, whatever a lagging read shows, so it holds nothing (adversary i38).
  if (rows.some((r) => r.chain === null && r.ahead !== "opened" && !cannotOpenAnyMore(r))) return true;
  // One the network could not be asked about just now, started in the last few minutes: the same (adversary i35).
  // Older ones are weighed against the ledger read at the press (unreadableMayLand).
  if (rows.some((r) => r.chain === "unreadable" && startedRecently(r.created_at))) return true;
  // The record as reserveOpening read it under the lock, which decides (Codex invoices R11 #1), or read here for the
  // cheap check at the press. A record that cannot be read is left to reserveOpening, which refuses it in its own words.
  let saved = snapshot;
  if (!saved) {
    const o = readOpenings();
    saved = o.kind === "ok" ? o.map : {};
  }
  const refs = new Set([...openingUnknown.keys(), ...Object.keys(saved)]);
  const onChain = new Set(rows.filter((r) => (r.chain !== null && r.chain !== "unreadable") || r.ahead === "opened").map((r) => r.invoice_ref));
  return [...refs].some((ref) => !onChain.has(ref) && mayStillOpen(ref, saved));
}

/**
 * Whether an entry the network could not be asked about may still open, given the latest ledger: its opening can land
 * up to opens_by_ledger, so until the network is past that it may (adversary i35). Without a usable opens_by_ledger,
 * only while it was started recently.
 */
function unreadableMayLand(r: ShownRow, tip: number): boolean {
  if (r.chain !== "unreadable") return false;
  return Number.isSafeInteger(r.opens_by_ledger) && r.opens_by_ledger > 0 ? tip <= r.opens_by_ledger : startedRecently(r.created_at);
}

const OPENING_PENDING = "An earlier invoice's opening has no answer yet and may still go through, so nothing was opened. Reload this page in a few minutes and check the list before opening another.";

const STILL_OPENING = "Not on chain yet. Its opening's answer was lost, so it may still appear: reload the page in a few minutes before removing it.";

const ACCOUNT_CHANGED = "The signed-in account changed in another tab, so nothing was opened. Reloading for the account signed in now.";

/** Longest wait for loading the wallet kit and restoring the saved wallet: the wallet page's limit (decisions 2026-11-26, r4e). */
const RESTORE_TIMEOUT_MS = 30_000;

const SIGN_IN_UNCHECKED = "Caracal could not verify your sign-in. Check your connection and reload the page, or sign out and sign in again.";

/**
 * Why the saved wallet could not be restored, in true words (decisions r4p, r4q). smart-account-kit 0.10.0
 * says "not found on-chain" for any failed lookup, a network failure included, so the wallet's contract is
 * looked up on the network itself, as the wallet page does. An answer with no entry does not prove the wallet
 * is gone (an RPC may leave out archived data). Null for an error that is not the kit's lookup failure.
 */
async function restoreFailure(e: unknown, rpc: unknown): Promise<{ message: string; signOut?: boolean } | null> {
  const credential = credentialInKitError(e);
  if (!credential) return null;
  let contractId: string;
  try {
    contractId = walletAddressFor(credential, NETWORK.passphrase);
  } catch {
    contractId = "";
  }
  const status = contractId ? await walletStatus(rpc as LedgerReader | undefined, contractId) : "unknown";
  if (status === "not-found") {
    return {
      message:
        "Your saved wallet was not found on Stellar testnet. That does not prove it is gone: if you created it in the last few minutes the network may not show it yet, so wait a minute and reload; its data may also have expired, which the network does not always show. If the test network was reset, sign out and sign in again, then set up your wallet on the Wallet page.",
      signOut: true,
    };
  }
  if (status === "archived") return { message: "Your wallet exists on Stellar testnet, but its data has expired and must be restored before it can be used. Caracal cannot restore it yet. Do not create another wallet." };
  if (status === "present") return { message: "Your wallet exists on Stellar testnet, but Caracal could not load it just now. Reload the page in a moment." };
  return { message: "Caracal could not reach the Stellar network to load your saved wallet. Check your connection and reload the page." };
}

/** good: it happened. bad: it did not (or the page cannot go on). unsure: it may have happened. */
type Tone = "good" | "bad" | "unsure";
const TONE_CLASS: Record<Tone, string> = { good: "msg msg-good", bad: "msg msg-bad", unsure: "msg msg-unsure" };

/** What a person is told about a write that did not finish cleanly. */
function outcomeText(o: Exclude<WriteOutcome, { kind: "done" }>, what: string): string {
  if (o.kind === "not-sent") return `${what} did not go through. ${o.message}`;
  if (o.kind === "failed") return `${what} failed on the network, and nothing changed. ${o.message}`;
  return `${what}: the answer was lost, so it may have gone through. Do not repeat it yet. Reload this page and check the list first. ${o.message}`;
}

/** Bumped by every list read: a read that finishes after a newer one began is dropped. */
let listReads = 0;

/** The first letters of a client name, for the round avatar. */
const initialsOf = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? (w[w.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?";
};

export default function InvoicesPage() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [amount, setAmount] = useState("");
  const [client, setClient] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNoticeText] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // How the notice looks is set with its text, never guessed from the words.
  const [noticeTone, setNoticeTone] = useState<Tone>("bad");
  // Draws the page again once a cancellation is recorded, so its row is held at once (adversary i21). Last, as tests
  // set state by position.
  const [, setRecorded] = useState(0);

  function setNotice(text: string | null, tone: Tone = "bad") {
    setNoticeText(text);
    setNoticeTone(tone);
  }

  async function refresh(account: string, wallet: string, split: string) {
    // Reads can finish out of order (each row read may take up to 20 s): only the latest one started is shown,
    // so an older read never puts back a row a newer one saw change (a cancelled invoice shown as open again).
    const mine = ++listReads;
    const kit = await bounded(getKit(), "Loading the wallet kit", RESTORE_TIMEOUT_MS);
    const rows = await loadRows(kit.rpc, await bounded(listDetails(db()), "Reading your saved invoices"), split);
    if (mine !== listReads) return;
    setLoad({ kind: "ready", account, wallet, split, rows: rows.map(shown) });
  }

  /** Another tab signed in as someone else (or signed out): this page's wallet and form belong to the old account, so it starts again. */
  function accountChanged() {
    setLoad({ kind: "loading" });
    window.location.reload();
  }

  useEffect(() => {
    let gone = false;
    let unfollow = () => {};
    let loadedKit: { rpc?: unknown } | undefined;
    // Another tab recorded or settled a cancellation, or confirmed one: the rows are drawn again, so heldNow holds or
    // releases them at once instead of at this page's next draw (adversary i23).
    const otherTab = () => setRecorded((n) => n + 1);
    if (typeof window.addEventListener === "function") window.addEventListener("storage", otherTab);
    (async () => {
      if (!supabaseEnvOrNull()) return window.location.replace("/signin");
      const auth = supabaseBrowser().auth;
      // Bounded like every other read here (adversary i21): a check that never answers says so instead of loading for ever.
      const me: SignInState = await bounded(readSignInState(auth), "Checking your sign-in").catch(() => ({ kind: "unverified" }) as const);
      if (me.kind === "signed-out") return window.location.replace("/signin");
      if (me.kind === "unverified") return setLoad({ kind: "error", message: SIGN_IN_UNCHECKED, signOut: true });
      if (gone) return;
      unfollow = followAccount(auth, me.id, accountChanged);
      const kit = await bounded(getKit(), "Loading the wallet kit", RESTORE_TIMEOUT_MS);
      loadedKit = kit;
      // Only a wallet this account connected on this browser is used (the same rule as the wallet page).
      const wallet = (await mayRestoreWallet(browserStore, kit, me.id)) ? await bounded(kit.connectWallet(), "Restoring your saved wallet", RESTORE_TIMEOUT_MS) : null;
      if (gone) return;
      if (!wallet) return setLoad({ kind: "no-wallet" });
      const split = splitAddressFor(wallet.contractId);
      const cfg = await readConfig(kit.rpc, split);
      if (gone) return;
      if (!cfg) return setLoad({ kind: "no-split", split });
      if (!isCaracalSplit(split, cfg) || cfg.owner !== wallet.contractId) {
        throw new Error("The contract at your split address is not a Caracal split owned by your wallet, so Caracal will not use it.");
      }
      await refresh(me.id, wallet.contractId, split);
    })().catch(async (e: unknown) => {
      console.error("invoices page:", e instanceof Error ? e.message : String(e));
      if (gone) return;
      const failure = await restoreFailure(e, loadedKit?.rpc);
      if (gone) return;
      if (failure) return setLoad({ kind: "error", message: `Caracal could not load your invoices. ${failure.message}`, signOut: failure.signOut });
      const text = e instanceof Error ? e.message : String(e);
      setLoad({ kind: "error", message: text === HTTPS_RPC_REQUIRED ? text : `Caracal could not load your invoices. ${text}` });
    });
    return () => {
      gone = true;
      if (typeof window.removeEventListener === "function") window.removeEventListener("storage", otherTab);
      unfollow();
    };
  }, []);

  async function create(ready: Ready) {
    if (creating) return;
    creating = true;
    try {
      // A step that throws must end the "Waiting for your passkey" stage with a message, never leave it spinning.
      await createOnce(ready).catch((e: unknown) => {
        console.error("create invoice:", e);
        setBusy(null);
        setNotice(`Caracal could not finish opening the invoice: ${e instanceof Error ? e.message : String(e)} Reload the page to see whether it was opened.`);
      });
    } finally {
      creating = false;
    }
  }

  async function createOnce(ready: Ready) {
    setNotice(null);
    if (openingMayStillLand(ready.rows)) return setNotice(OPENING_PENDING, "unsure");
    const stroops = parseUsdc(amount);
    if (stroops === null) return setNotice("Enter the amount in USDC as a number above 0, with at most 7 decimals, for example 150 or 150.50.");
    const details = checkDetails(client, description);
    if (!details.ok) return setNotice(details.why);
    // The due date is fixed at the press: the one saved and the one shown on "Pay link ready" are the same (adversary v1).
    const dueOn = chosenDueOn();
    if (!dueStillOk(dueOn)) return setNotice("The due day you picked has passed. Pick the due date again.");
    const ref = newInvoiceRef();
    // Reserved at the press, under the Web Lock with the check above made again (Codex invoices R9), before the slow
    // steps (the sign-in check, the ledger read, the details save), and renewed while the opening is prepared and on
    // its way, so another tab's Create holds back from the start, and a reload or a closed tab mid-send still holds
    // back Create and "Remove this entry" until the opening can no longer land (adversary i34). Let go again at once
    // if nothing was sent.
    const reserved = await reserveOpening(ready.rows, ref);
    if (!reserved.ok) return reserved.why === "held" ? setNotice(OPENING_PENDING, "unsure") : setNotice(RESERVE_REFUSED[reserved.why], "bad");
    const beat = setInterval(() => renewOpening(ref), OPENING_HEARTBEAT_MS);
    const leaving = () => (lostOpenings.has(ref) ? undefined : rememberUnknownOpening(ref));
    window.addEventListener?.("pagehide", leaving);
    const prepareAndOpen = async (): Promise<WriteOutcome | void> => {
      setBusy("Opening the invoice on Stellar. Approve it with your passkey.");
      let kit: Awaited<ReturnType<typeof getKit>>;
      try {
        kit = await getKit();
      } catch (e) {
        setBusy(null);
        return setNotice(`Caracal could not load the wallet kit, so nothing was opened. ${e instanceof Error ? e.message : String(e)}`);
      }
      // The details go into the rows of whoever is signed in at the moment they are saved (supabase-js reads the
      // session shared by every tab), so the account is read again here: another tab may have switched it.
      // Bounded: a database that never answers ends in "could not verify", not an endless busy page (adversary i15).
      const now: SignInState = await bounded(readSignInState(supabaseBrowser().auth), "Checking your sign-in").catch(() => ({ kind: "unverified" }) as const);
      if (now.kind !== "verified" || now.id !== ready.account) {
        setBusy(null);
        if (now.kind === "unverified") return setNotice("Caracal could not verify your sign-in, so nothing was opened. Check your connection and try again.");
        setNotice(ACCOUNT_CHANGED);
        return accountChanged();
      }
      // The opening cannot land after this ledger (its passkey signature expires), which is saved with the details,
      // so any device can tell when an entry that never reached the chain is safe to remove (Codex invoices R1 #2).
      let opensBy: number;
      let tip: number;
      try {
        tip = await latestLedger(kit.rpc);
        if (ready.rows.some((r) => unreadableMayLand(r, tip))) {
          setBusy(null);
          return setNotice(OPENING_PENDING, "unsure");
        }
        opensBy = tip + OPENING_LEDGERS;
      } catch (e) {
        setBusy(null);
        return setNotice(`Caracal could not read the Stellar network, so nothing was opened. Try again. ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        // The details are saved first, so an invoice that reached the chain always has its client name here. The
        // account checked above is sent as the owner, so a session switched since then is refused by the database.
        // Bounded (adversary i15). A save that answers late may still add the entry: it then shows as never opened,
        // and can be removed once the network passes its last ledger, like any opening that did not finish.
        await bounded(saveDetails(db(), { owner_id: ready.account, invoice_ref: ref, split: ready.split, client_name: details.name, description: details.description, opens_by_ledger: opensBy, due_on: dueOn }), "Saving the client's name");
      } catch (e) {
        setBusy(null);
        return setNotice(`Caracal could not save the client's name, so nothing was opened. If an entry for it appears in the list, it was never opened and can be removed. ${e instanceof Error ? e.message : String(e)}`);
      }
      // Just before sending: the reservation must still be this tab's, and no other opening may still land by its
      // recorded last ledger; this one's is recorded (Codex invoices R11 #2). Otherwise nothing is sent.
      const hold = await holdForSend(ref, opensBy, tip);
      if (!hold.ok) return { kind: "not-sent", message: SEND_HOLD_REFUSED[hold.why] };
      sending = true;
      return await createInvoice(kit, ready.split, ref, stroops, opensBy);
    };
    // Set just before the send: from then on the record is kept unless the outcome says otherwise, even if a step throws.
    let sending = false;
    let outcome: WriteOutcome | void;
    try {
      outcome = await prepareAndOpen();
    } finally {
      clearInterval(beat);
      window.removeEventListener?.("pagehide", leaving);
      if (!sending) forgetOpening(ref);
    }
    if (!outcome) return;
    if (outcome.kind === "not-sent" || outcome.kind === "failed") {
      // Nothing is on chain: the saved details are removed again.
      try {
        // Bounded, so the outcome is shown even when the database does not answer (adversary i15).
        await bounded(deleteDetails(db(), ref), "Removing the unused details");
      } catch (e) {
        console.error("could not remove unused invoice details:", e instanceof Error ? e.message : String(e));
      }
    }
    setBusy(null);
    if (outcome.kind === "unknown") rememberUnknownOpening(ref);
    else forgetOpening(ref);
    // Confirmed on chain: a read that has not caught up must not call it unopened (shown()).
    if (outcome.kind === "done") await updateConfirmed(ref, "opened");
    let said: string;
    if (outcome.kind !== "done") said = outcomeText(outcome, "Opening the invoice");
    else {
      // The sheet turns to "Pay link ready" with these (new-invoice.tsx), as the design's sheet does.
      announceOpened({ link: `${window.location.origin}${payPath(ready.split, ref)}`, amount: formatUsdc(stroops), client: details.name, dueOn, split: ready.split, ref });
      setAmount("");
      setClient("");
      setDescription("");
      said = "Invoice opened. Copy its pay link below and send it to your client.";
    }
    setNotice(said, outcome.kind === "done" ? "good" : outcome.kind === "unknown" ? "unsure" : "bad");
    if (outcome.kind !== "not-sent" && outcome.kind !== "failed") await refresh(ready.account, ready.wallet, ready.split).catch(listFailed(said));
  }

  async function cancel(ready: Ready, ref: string) {
    // Read again at the press, as copy() does: another tab may have confirmed this cancellation since the row was drawn,
    // and a second one would only be refused (Codex invoices R7, the lower-impact note).
    // The shared final record too: this browser's pay page, or another tab, may have seen it paid or cancelled (adversary i30).
    const seen = finalSeen(ready.split, ref);
    if (seen !== null) {
      setRecorded((n) => n + 1);
      return setNotice(FINAL_TEXT[seen], seen === "paid" ? "good" : "bad");
    }
    setNotice(null);
    setBusy("Cancelling the invoice. Approve it with your passkey.");
    let kit: Awaited<ReturnType<typeof getKit>>;
    try {
      kit = await getKit();
    } catch (e) {
      setBusy(null);
      return setNotice(`Caracal could not load the wallet kit, so nothing was cancelled. ${e instanceof Error ? e.message : String(e)}`);
    }
    // The cancellation's last ledger is fixed before the passkey is asked, and kept in this browser until its
    // outcome is known, so a lost answer is shown on the row, after a reload too (Codex invoices R3 #2).
    let cancelBy: number;
    try {
      cancelBy = (await latestLedger(kit.rpc)) + OPENING_LEDGERS;
    } catch (e) {
      setBusy(null);
      return setNotice(`Caracal could not read the Stellar network, so nothing was cancelled. ${e instanceof Error ? e.message : String(e)}`);
    }
    // An earlier cancellation from this browser (this page before a reload, or another tab) may still land: nothing
    // new is sent, read now, at the press, as the pay page does for a payment (adversary i15). The list is read
    // again, which settles that record once the invoice reads cancelled or paid, or open past its last ledger.
    // Recorded under the lock, only when none is, and read back: another tab's cancellation recorded meanwhile holds
    // this one back, and nothing is sent when another tab holds the lock or storage will not keep the record (R4).
    const slot = cancelSlot(ref);
    const begun = await beginAttempt(slot, cancelBy);
    if (!begun.ok && "held" in begun) {
      const earlier = begun.held.by;
      setBusy(null);
      setNotice(CANCELLING_TEXT(earlier), "unsure");
      return refresh(ready.account, ready.wallet, ready.split).catch(listFailed(CANCELLING_TEXT(earlier)));
    }
    if (!begun.ok) {
      setBusy(null);
      return setNotice(refusedText(begun.refused, "cancellation"), begun.refused === "busy" ? "unsure" : "bad");
    }
    // The record now holds the row ("Cancelling", no pay link, no Cancel): the last draw was from before it (adversary i21).
    setRecorded((n) => n + 1);
    const outcome = await cancelInvoice(kit, ready.split, ref, cancelBy);
    // Confirmed on chain: a read that has not caught up must not offer the pay link again (shown()). Kept before the
    // cancellation's own record goes, and that record stays when storage refuses it, so a reload that reads a node a
    // ledger behind still holds the row (adversary i23); it then says the cancellation may still go through until
    // a read settles it, while this tab, which remembers the confirmation, says it was cancelled.
    const confirmedKept = outcome.kind === "done" && (await keepCancelled(ready.split, ref));
    // Only this attempt's own record is removed, never one another tab recorded (R4 #1).
    if (outcome.kind === "not-sent" || outcome.kind === "failed" || confirmedKept) await endAttempt(slot, begun.attempt.id);
    setBusy(null);
    const said = outcome.kind === "done" ? "Invoice cancelled. Its pay link no longer works." : outcomeText(outcome, "Cancelling the invoice");
    setNotice(said, outcome.kind === "done" ? "good" : outcome.kind === "unknown" ? "unsure" : "bad");
    await refresh(ready.account, ready.wallet, ready.split).catch(listFailed(said));
  }

  /** An entry the chain has no invoice for (opening it did not finish) can be removed from the list. */
  async function removeUnopened(ready: Ready, ref: string) {
    // Read again now: the list may be old, and only a read past the opening's last ledger proves it never landed.
    const row = ready.rows.find((r) => r.invoice_ref === ref);
    let gone = false;
    try {
      const kit = await getKit();
      const { invoice, ledger } = await readInvoiceAt(kit.rpc, ready.split, ref);
      gone = row !== undefined && cannotOpenAnyMore({ chain: invoice, readAt: ledger, opens_by_ledger: row.opens_by_ledger });
    } catch (e) {
      console.error("could not check an entry before removing it:", e instanceof Error ? e.message : String(e));
    }
    if (!gone) {
      setNotice("Caracal could not confirm that this invoice can no longer be opened, so its entry was kept. Reload the page in a few minutes and try again.", "unsure");
      return refresh(ready.account, ready.wallet, ready.split).catch(listFailed("The entry was kept."));
    }
    try {
      await bounded(deleteDetails(db(), ref), "Removing the entry");
    } catch (e) {
      return setNotice(`Caracal could not remove that entry. ${e instanceof Error ? e.message : String(e)}`);
    }
    await refresh(ready.account, ready.wallet, ready.split).catch(listFailed("Entry removed."));
  }

  /** A list read that failed after a write: what the write did is kept, and the failed read is added to it. */
  function listFailed(said: string) {
    return (e: unknown) => setNotice(`${said} The invoice list could not be refreshed, so it may be out of date. Reload the page. ${e instanceof Error ? e.message : String(e)}`, "unsure");
  }

  async function copy(link: string, split: string, ref: string, how: "copy" | "share" = "copy") {
    // Copy and Share both hand the link over, so both are checked here (adversary zc1). Read again at the press: another tab may have recorded or confirmed a cancellation since this row was drawn
    // (adversary i23), or this browser may have seen the invoice paid or cancelled (the shared final record, adversary i30).
    const seen = finalSeen(split, ref);
    if (seen !== null) {
      setRecorded((n) => n + 1);
      return setNotice(FINAL_TEXT[seen], seen === "paid" ? "good" : "bad");
    }
    const cancelBy = cancelPendingOf(ref);
    if (cancelBy !== null) {
      setRecorded((n) => n + 1);
      return setNotice(CANCELLING_TEXT(cancelBy), "unsure");
    }
    if (how === "share") return void navigator.share({ title: "Caracal invoice", url: link }).catch(() => {});
    try {
      await navigator.clipboard.writeText(link);
      setCopied(ref);
    } catch {
      setNotice(`Caracal could not copy the link. Select and copy it yourself: ${link}`);
    }
  }

  return (
    <main className="main" id="main" tabIndex={-1}>
      <div className="page-head">
        <div>
          <h1 id="title">Invoices</h1>
        </div>
      </div>
      <div className="inv">
        <div className="inv-main">
          {load.kind === "loading" && <p className="small muted">Loading your invoices.</p>}
          {load.kind === "error" && (
            <div className="iv-msg">
              <span className="fail-shape" aria-hidden="true">
                <Ic id="i-alert" cls="i" />
              </span>
              <p className="msg msg-bad">{load.message}</p>
              {load.signOut && (
                <a className="link small self-start" href="/signin">
                  Sign out on the sign-in page
                </a>
              )}
            </div>
          )}
          {load.kind === "no-wallet" && (
            <div className="iv-msg">
              <span className="done-shape soft" aria-hidden="true">
                <Ic id="i-wallet" cls="i" />
              </span>
              <p className="msg msg-info">
                Invoices are opened from your Caracal wallet. <a className="link" href="/wallet">Create or connect your wallet</a> first.
              </p>
            </div>
          )}
          {load.kind === "no-split" && (
            <div className="iv-msg">
              <span className="done-shape soft" aria-hidden="true">
                <Ic id="i-pie" cls="i" />
              </span>
              <p className="msg msg-info">
                Your split contract is not on Stellar yet, so there is nothing to open an invoice on. <a className="link" href="/split">Set up your split</a> first.
              </p>
            </div>
          )}
          {load.kind === "ready" && (
            <>
              <NewInvoice
                heldBack={heldBack}
                busy={busy}
                notice={notice}
                noticeClass={TONE_CLASS[noticeTone]}
                tone={noticeTone}
                draft={{
                  account: load.account,
                  amount,
                  client,
                  description,
                  restore: (d) => {
                    setAmount(d.amount);
                    setClient(d.client);
                    setDescription(d.description);
                  },
                }}
              >
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void create(load);
                  }}
                >
                  <div className="nv-head">
                    <h2 id="new-title">New invoice</h2>
                  </div>
                  <div className="amt-hero">
                    <label className="sr-only" htmlFor="f-amount">
                      Amount in USDC
                    </label>
                    <span className="ah-line">
                      <span className="ah-cur" aria-hidden="true">
                        $
                      </span>
                      <input id="f-amount" inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: `${Math.max(1, amount.length) + 0.4}ch` }} autoFocus />
                    </span>
                    <span className="ah-sub num">Paid in USDC</span>
                  </div>
                  <div className="tf-group">
                    <div className="tf">
                      <input id="f-client" className="input" autoComplete="off" placeholder=" " value={client} maxLength={120} onChange={(e) => setClient(e.target.value)} />
                      <label htmlFor="f-client">Client</label>
                    </div>
                    <DueRow disabled={busy !== null} />
                    <div className="tf">
                      {/* A tall box as the mock draws it; one line of text all the same (a line break is taken as a space). */}
                      <textarea id="f-note" className="input" rows={2} autoComplete="off" placeholder=" " value={description} maxLength={500} onChange={(e) => setDescription(e.target.value.replace(/[\r\n]+/g, " "))} />
                      <label htmlFor="f-note">What it&apos;s for (optional)</label>
                    </div>
                  </div>
                  <div className="nv-btns">
                    <SaveDraft f={{ account: load.account, amount, client, description, restore: () => {} }} />
                    <button className="btn btn-green sl" type="submit" disabled={busy !== null}>
                      Create pay link
                    </button>
                  </div>
                  <p className="nv-fine right">Your passkey confirms it&apos;s you.</p>
                </form>
              </NewInvoice>
              {busy && <p className="small muted">{busy}</p>}
              {notice && <p className={TONE_CLASS[noticeTone]}>{notice}</p>}
              {(() => {
                // The design's list (design/site/invoices.html): a summary hero, filter chips, rows grouped by state and the
                // chosen invoice's details beside the list on laptops, as a sheet on phones (Joshua, 1 Dec). The filter and the
                // chosen invoice live in the address (radio inputs, #inv-<ref> with :target), so the page keeps its hooks.
                const rows = load.rows.map((row) => {
                  const r = heldNow(row);
                  const onChain = typeof r.chain === "object" && r.chain !== null ? r.chain : null;
                  const unsure = Boolean(r.ahead || r.cancelling !== undefined || r.chain === "unreadable" || (r.chain === null && (r.stillOpening || r.startedRecently || r.mayOpen)));
                  const group: "sent" | "paid" | "cancelled" | "check" = unsure || !onChain ? "check" : onChain.status === "paid" ? "paid" : onChain.status === "cancelled" ? "cancelled" : "sent";
                  const said = r.ahead ? AHEAD_TEXT[r.ahead] : r.cancelling !== undefined ? CANCELLING_TEXT(r.cancelling) : r.chain === null && r.stillOpening ? STILL_OPENING : r.chain === null && r.startedRecently ? STARTED_RECENTLY : r.chain === null && r.mayOpen ? MAY_OPEN : statusText(r.chain);
                  const due = r.due_on && /^\d{4}-\d{2}-\d{2}$/.test(r.due_on) ? r.due_on : null;
                  const chip = unsure ? ["st-draft", "Checking"] : !onChain ? ["st-cancelled", "Not opened"] : onChain.status === "paid" ? ["st-paid", "Paid"] : onChain.status === "cancelled" ? ["st-cancelled", "Cancelled"] : ["st-sent", "Sent"];
                  const sub = group === "sent" ? (due ? `due ${shortDay(due)}` : "waiting for payment") : group === "paid" ? "paid" : group === "cancelled" ? "cancelled" : said;
                  return { r, onChain, unsure, group, said, due, chip, sub, link: `${window.location.origin}${payPath(r.split, r.invoice_ref)}`, id: `inv-${r.invoice_ref}` };
                });
                const count = (g: string) => rows.filter((x) => g === "all" || x.group === g).length;
                const owed = rows.reduce((a, x) => (x.group === "sent" && x.onChain ? a + x.onChain.amount : a), BigInt(0));
                const nextDue = rows.filter((x) => x.group === "sent" && x.due).map((x) => x.due!).sort()[0];
                const nSent = count("sent");
                const GROUPS: [string, string][] = [["sent", "Sent"], ["check", "Needs a look"], ["paid", "Paid"], ["cancelled", "Cancelled"]];
                return (
                  <div className="iv-two">
                    <div className="iv-col">
                    <div className="iv-hero-wrap" role="region" aria-label="Summary">
                      <div className="cat read" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.CAT }} />
                      <div className="iv-hero">
                        <span className="iv-k">Waiting to be paid</span>
                        <span className="iv-big num">
                          <span>{formatUsdc(owed)}</span>
                          <small>USDC</small>
                        </span>
                        <span className="iv-sub">{owed > BigInt(0) ? "What your clients still have to pay, in USDC." : "Nothing waiting right now."}</span>
                        <span className="iv-row">
                          <span className="iv-stat">
                            <b className="num">{nSent}</b>
                            {nSent === 1 ? "invoice sent" : "invoices sent"}
                            {nextDue ? `, next due ${shortDay(nextDue)}` : ""}
                          </span>
                          <span className="iv-stat">
                            <b className="num">{count("paid")}</b>
                            {count("paid") === 1 ? "invoice paid" : "invoices paid"}
                          </span>
                        </span>
                      </div>
                      <div className="cat-paws read" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.READ_PAWS }} />
                    </div>

                    {rows.length > 0 && (
                      <div className="iv-filters" role="radiogroup" aria-label="Show invoices">
                        {[["all", "All"], ["sent", "Sent"], ["check", "Needs a look"], ["paid", "Paid"], ["cancelled", "Cancelled"]]
                          .filter(([k]) => k === "all" || count(k) > 0)
                          .map(([k, l]) => (
                            <label key={k} className="fchip sl">
                              <input className="sr-only" type="radio" name="iv-filter" id={`ivf-${k}`} value={k} defaultChecked={k === "all"} />
                              {l}
                              <span className="fc-n num">{count(k)}</span>
                            </label>
                          ))}
                      </div>
                    )}

                    <div className="iv-list" id="list">
                      {rows.length === 0 && (
                        <div className="iv-msg">
                          <span className="done-shape soft" aria-hidden="true">
                            <Ic id="i-invoice" cls="i" />
                          </span>
                          <h2>No invoices yet</h2>
                          <p className="small muted">Create your first invoice and Caracal gives you a link to send your client. They pay in USDC, and the money is split into your pots as it arrives.</p>
                        </div>
                      )}
                      {GROUPS.filter(([g]) => count(g) > 0).map(([g, title]) => (
                        <section key={g} className="grp" data-g={g} aria-label={title}>
                          <h2 className="sub">{title}</h2>
                          <ul className="list">
                            {rows
                              .filter((x) => x.group === g)
                              .map((x) => (
                                <li key={x.r.invoice_ref}>
                                  <a className="li iv-li sl" href={`#${x.id}`}>
                                    <span className={`lic who-ic ${x.group === "paid" ? "c-green" : x.group === "sent" ? "c-ink" : x.group === "check" ? "c-brown" : "c-mute"}`} aria-hidden="true">
                                      {initialsOf(x.r.client_name)}
                                    </span>
                                    <span className="lt">
                                      <b>{x.r.client_name}</b>
                                      <span>{x.sub}</span>
                                    </span>
                                    <span className="iv-end">
                                      {x.onChain && <b className={`num ${x.group === "cancelled" ? "struck" : ""}`}>{formatUsdc(x.onChain.amount)}</b>}
                                      <span className={`stchip ${x.chip[0]}`}>{x.chip[1]}</span>
                                    </span>
                                    <span className="mo-chev" aria-hidden="true">
                                      <Ic id="i-chev" cls="i-sm" />
                                    </span>
                                  </a>
                                </li>
                              ))}
                          </ul>
                        </section>
                      ))}
                    </div>
                    </div>

                    <aside className="inv-pane iv-pane" aria-label="Invoice details">
                      {rows.length > 0 && <p className="iv-none iv-pick pane-card">Pick an invoice to see it here.</p>}
                      {rows.map((x) => {
                        const r = x.r;
                        return (
                          <article key={r.invoice_ref} id={x.id} className="pane-card iv-detail" aria-label={`Invoice for ${r.client_name}`}>
                            <div className="dt-head">
                              <span className={`lic shp-cookie who-ic ${x.group === "paid" ? "c-green" : x.group === "sent" ? "c-ink" : x.group === "check" ? "c-brown" : "c-mute"}`} aria-hidden="true">
                                {initialsOf(r.client_name)}
                              </span>
                              <span className="lt">
                                <b>{r.client_name}</b>
                                <span>{x.sub}</span>
                              </span>
                              <span className={`stchip ${x.chip[0]}`}>{x.chip[1]}</span>
                              <a className="ib sl dt-x iv-close" href="#list" aria-label="Close">
                                <Ic id="i-x" cls="i-sm" />
                              </a>
                            </div>
                            {x.onChain && (
                              <div className={`dt-amt num ${x.group === "cancelled" ? "struck" : ""}`}>
                                {formatUsdc(x.onChain.amount)}
                                <small>USDC</small>
                              </div>
                            )}
                            <dl className="dt-facts">
                              <div>
                                <dt>Issued</dt>
                                <dd>{/^\d{4}-\d{2}-\d{2}/.test(r.created_at) ? shortDay(lagosToday(new Date(r.created_at))) : ""}</dd>
                              </div>
                              {x.due && (
                                <div>
                                  <dt>Due</dt>
                                  <dd>{shortDay(x.due)}</dd>
                                </div>
                              )}
                              {r.description && (
                                <div>
                                  <dt>For</dt>
                                  <dd>{r.description}</dd>
                                </div>
                              )}
                            </dl>
                            {x.unsure || !x.onChain ? (
                              <div className={`chip ${x.unsure ? "chip-unsure" : "chip-bad"} self-start chip-wrap`}>
                                <p>{x.said}</p>
                              </div>
                            ) : (
                              <p className="dt-state">{x.said}</p>
                            )}
                            {r.chain === null && !r.stillOpening && !r.startedRecently && !r.mayOpen && !r.ahead && (
                              <p>
                                <button className="link small" onClick={() => void removeUnopened(load, r.invoice_ref)}>
                                  Remove this entry
                                </button>
                              </p>
                            )}
                            {!r.ahead && r.cancelling === undefined && x.onChain?.status === "open" && (
                              <>
                                <div className="link-card">
                                  <span className="lk-ic">
                                    <Ic id="i-link" />
                                  </span>
                                  <span className="lk-url num">{x.link}</span>
                                </div>
                                <div className="nv-btns two">
                                  <button className="btn btn-outline btn-sm sl" onClick={() => void copy(x.link, load.split, r.invoice_ref)}>
                                    <Ic id="i-copy" />
                                    {copied === r.invoice_ref ? "Link copied" : "Copy pay link"}
                                  </button>
                                  <button className="btn btn-green btn-sm sl" type="button" onClick={() => void copy(x.link, load.split, r.invoice_ref, typeof navigator.share === "function" ? "share" : "copy")}>
                                    <Ic id="i-share" />
                                    Share
                                  </button>
                                </div>
                                <p className="nv-fine">Your client opens the link and pays this exact amount in USDC.</p>
                                <button className="btn btn-text danger sl dt-cancel" disabled={busy !== null} onClick={() => void cancel(load, r.invoice_ref)}>
                                  Cancel invoice
                                </button>
                              </>
                            )}
                            {x.onChain?.status === "paid" && (
                              <p className="small muted">
                                {r.txHash ? (
                                  <a className="link" href={explorerLink("tx", r.txHash)}>
                                    View the payment on Stellar testnet
                                  </a>
                                ) : (
                                  "The payment's link could not be found (the network keeps about a week of payment history)."
                                )}
                              </p>
                            )}
                            {x.onChain?.status === "cancelled" && !x.unsure && <p className="nv-fine">This pay link no longer works. If your client opens it, they see that the invoice was cancelled.</p>}
                          </article>
                        );
                      })}
                    </aside>
                  </div>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
