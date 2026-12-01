// The Tax page's answers (does all income arrive in this wallet, income elsewhere, rent), kept in this browser per wallet
// and per tax year, so the page asks them once a year instead of on every visit (Joshua, 1 Dec). Only answers are kept:
// the page runs a fresh estimate from them on opening. A record that cannot be read is no record.

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

export type TaxAnswers = { scope: "all" | "elsewhere"; elsewhere: string; rent: string };

const key = (wallet: string) => `caracal.taxAnswers.${wallet}`;
const MAX = 40;

function parseTaxAnswers(raw: string | null, taxYear: number): TaxAnswers | null {
  try {
    const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!v || v.taxYear !== taxYear || (v.scope !== "all" && v.scope !== "elsewhere")) return null;
    // Any answer that is not text or too long makes the whole record unusable: a blanked one would estimate a different
    // amount than the person gave (adversary w1).
    const ok = (x: unknown): x is string => typeof x === "string" && x.length <= MAX;
    if (!ok(v.elsewhere) || !ok(v.rent)) return null;
    return { scope: v.scope, elsewhere: v.scope === "elsewhere" ? v.elsewhere : "", rent: v.rent };
  } catch {
    return null;
  }
}

/** One read decides: the kept answers, null when there are none, or "unreadable" when the store refused the read
 *  (Codex release R5 #1). */
export function peekTaxAnswers(store: Pick<Store, "getItem">, wallet: string, taxYear: number): TaxAnswers | null | "unreadable" {
  let raw: string | null;
  try {
    raw = store.getItem(key(wallet));
  } catch {
    return "unreadable";
  }
  return parseTaxAnswers(raw, taxYear);
}

export function readTaxAnswers(store: Pick<Store, "getItem">, wallet: string, taxYear: number): TaxAnswers | null {
  const kept = peekTaxAnswers(store, wallet, taxYear);
  return kept === "unreadable" ? null : kept;
}

/** True when this browser now holds exactly these answers, or none for this wallet. False when older answers are still
 *  there (storage refused both the update and the removal): no estimate may then be made from the newer ones, because
 *  the next visit would restore and estimate from the older ones (Codex release R2 #1, R3 #1). */
export function writeTaxAnswers(store: Store, wallet: string, taxYear: number, a: TaxAnswers): boolean {
  // Newer answers that cannot be kept must not leave older ones to be estimated from next time: the old record is
  // removed instead, and the page asks again. Only a removal that reads back as gone counts.
  const gone = () => {
    let removed = false;
    try {
      store.removeItem(key(wallet));
      removed = true;
    } catch {
      // Checked below.
    }
    // One read decides (Codex release R5 #1): a record that cannot be read counts as gone only when its removal went
    // through, since a store that refused the write, the removal and the read may show the older record again once it
    // reads (Codex release R4 #1; adversary zi1).
    const kept = peekTaxAnswers(store, wallet, taxYear);
    return kept === "unreadable" ? removed : kept === null;
  };
  // An answer too long to keep whole is not kept at all: a cut one would estimate a different amount next time (adversary t26).
  // Only what is stored is measured: with scope "all" the elsewhere text is not kept, so leftover text there is no reason (adversary zj1).
  const elsewhere = a.scope === "elsewhere" ? a.elsewhere : "";
  if (elsewhere.length > MAX || a.rent.length > MAX) return gone();
  const v = JSON.stringify({ taxYear, scope: a.scope, elsewhere, rent: a.rent });
  try {
    store.setItem(key(wallet), v);
    // Kept only if it reads back as written.
    if (store.getItem(key(wallet)) === v) return true;
  } catch {
    // A refused write: whatever is stored is not these answers' own record.
  }
  return gone();
}
