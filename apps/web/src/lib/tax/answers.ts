// The Tax page's answers (does all income arrive in this wallet, income elsewhere, rent), kept in this browser per wallet
// and per tax year, so the page asks them once a year instead of on every visit (Joshua, 1 Dec). Only answers are kept:
// the page runs a fresh estimate from them on opening. A record that cannot be read is no record.

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

export type TaxAnswers = { scope: "all" | "elsewhere"; elsewhere: string; rent: string };

const key = (wallet: string) => `caracal.taxAnswers.${wallet}`;
const MAX = 40;

export function readTaxAnswers(store: Pick<Store, "getItem">, wallet: string, taxYear: number): TaxAnswers | null {
  try {
    const v = JSON.parse(store.getItem(key(wallet)) ?? "null") as Record<string, unknown> | null;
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

export function writeTaxAnswers(store: Store, wallet: string, taxYear: number, a: TaxAnswers): void {
  // Newer answers that cannot be kept must not leave older ones to be estimated from next time (Codex release R2 #1):
  // the old record is removed instead, and the page asks again.
  const forget = () => {
    try {
      store.removeItem(key(wallet));
    } catch {
      // Storage refuses even a removal: nothing more can be done from here.
    }
  };
  // An answer too long to keep whole is not kept at all: a cut one would estimate a different amount next time (adversary t26).
  if (a.elsewhere.length > MAX || a.rent.length > MAX) return forget();
  const v = JSON.stringify({ taxYear, scope: a.scope, elsewhere: a.scope === "elsewhere" ? a.elsewhere : "", rent: a.rent });
  try {
    store.setItem(key(wallet), v);
    // Kept only if it reads back as written.
    if (store.getItem(key(wallet)) !== v) forget();
  } catch {
    forget();
  }
}
