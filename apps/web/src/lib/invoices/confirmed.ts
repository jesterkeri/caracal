// What this browser saw confirmed on chain for an invoice (Codex invoices R3 #2, adversary i11, i17, i19, i23,
// Codex invoices R5 #1). Read by the invoices page while drawing; changed only under the map's own Web Lock.

import { browserLocks } from "@/lib/auth/creation-lock";

/**
 * Invoices whose opening or cancelling this browser saw confirmed ({ ref: "opened" | "cancelled" }, JSON).
 * A read right after (an RPC node a ledger behind) can still show the invoice missing or open; the row then
 * says what was confirmed and offers neither "Remove this entry" (on a live invoice) nor its pay link and
 * Cancel (on a cancelled one). An "opened" is dropped once a read agrees (a lagging read after that is held by the
 * opening's last ledger, opens_by_ledger). A "cancelled" is kept for good: a cancellation is final on chain (the
 * contract never reopens, pays or recreates a cancelled invoice), and a read that agreed proves nothing about the next
 * one, which may come from a node still behind and show the invoice open (Codex invoices R6).
 */
export const CONFIRMED_KEY = "caracal.invoiceConfirmed";
export type Confirmed = "opened" | "cancelled";
/** What the map keeps: the invoices page's records, and the pay page's "paid" under paidKey. */
export type Kept = Confirmed | "paid";
/**
 * The record that this browser saw an invoice paid or cancelled (adversary i27, i28, i29), written and read by the pay
 * page and the invoices page alike, kept under its own key so it never meets the invoices page's refs. Both are final and kept for good: the contract never unpays, reopens or
 * creates again an invoice under a used ref, so a later read showing it open comes from a node still behind.
 */
export const payKey = (split: string, ref: string) => `pay:${split}:${ref}`;
const final = (v: unknown) => v === "cancelled" || v === "paid";
const confirmedHere = new Map<string, Kept | null>();

/**
 * The stored map; {} for none or a damaged value (replaced on the next write, adversary i39); null when storage could
 * not be read, which is never taken as no record: a write from {} would erase every other invoice's final record
 * (adversary i45).
 */
function readConfirmed(): Record<string, unknown> | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(CONFIRMED_KEY);
  } catch {
    return null;
  }
  try {
    const v = JSON.parse(raw ?? "{}") as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Records what was confirmed (`what`), or drops the record once a read agrees (`what` null, `settled` the record that
 * read settled). Every tab of this browser shares the one map, so it is read and written under its own Web Lock
 * (tried for about a second if another tab holds it): two tabs confirming different invoices could otherwise each
 * rewrite the map from a copy without the other's entry (Codex invoices R5 #1). A drop removes only the record that
 * read settled, never one written since (a newer cancellation stays when an "opened" settles), and "opened" never
 * replaces "cancelled". Resolves true when storage now keeps the change (read back), so a reload still knows; false
 * when storage refused it, could not be read for about a second, or the lock could not be had, and this tab then still
 * remembers it.
 */
export async function updateConfirmed(ref: string, what: Kept | null, settled?: "opened"): Promise<boolean> {
  if (what !== null) confirmedHere.set(ref, what);
  else if (confirmedHere.get(ref) === settled) confirmedHere.set(ref, null);
  const write = () => {
    const saved = readConfirmed();
    if (saved === null) return "unreadable" as const; // nothing is written over it; tried again below
    if (what === null) {
      if (saved[ref] !== settled) return true; // a record written since stays
      delete saved[ref];
    } else if (!(what === "opened" && final(saved[ref]))) saved[ref] = what;
    window.localStorage.setItem(CONFIRMED_KEY, JSON.stringify(saved));
    const now = readConfirmed()?.[ref];
    return what === null ? now !== settled : now === what || (what === "opened" && final(now));
  };
  const locks = browserLocks();
  if (!locks || typeof locks.request !== "function") return false;
  for (let i = 0; i < 40; i++) {
    let entered = false;
    let kept = false as boolean | "unreadable";
    try {
      await locks.request(CONFIRMED_KEY, { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        entered = true;
        try {
          kept = write();
        } catch {
          // storage blocked: this tab still remembers it
        }
      });
    } catch {
      return false;
    }
    // A read that failed is tried again within the same second, so a passing failure still keeps the record; storage
    // that stays unreadable is never written over, and this tab still remembers it (adversary i45).
    if (entered && kept !== "unreadable") return kept;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

/**
 * The stored record first, which another tab may have written since this tab dropped its own (adversary i19: a tab
 * that had seen the invoice caught up kept null in memory and ignored another tab's confirmed cancellation), then
 * this tab's own copy, for a browser whose storage refused it.
 */
export function confirmedOf(ref: string): Kept | null {
  const v = readConfirmed()?.[ref];
  if (v === "opened" || v === "cancelled" || v === "paid") return v;
  return confirmedHere.get(ref) ?? null;
}
