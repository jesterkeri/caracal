// The Tax page's answers (does all income arrive in this wallet, income elsewhere, rent), kept in this browser per wallet
// and per tax year, so the page asks them once a year instead of on every visit (Joshua, 1 Dec). Only answers are kept:
// the page runs a fresh estimate from them on opening. A record that cannot be read is no record.

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

export type TaxAnswers = { scope: "all" | "elsewhere"; elsewhere: string; rent: string };

const key = (wallet: string) => `caracal.taxAnswers.${wallet}`;
const MAX = 40;

export function readTaxAnswers(store: Store, wallet: string, taxYear: number): TaxAnswers | null {
  try {
    const v = JSON.parse(store.getItem(key(wallet)) ?? "null") as Record<string, unknown> | null;
    if (!v || v.taxYear !== taxYear || (v.scope !== "all" && v.scope !== "elsewhere")) return null;
    const text = (x: unknown) => (typeof x === "string" && x.length <= MAX ? x : "");
    return { scope: v.scope, elsewhere: v.scope === "elsewhere" ? text(v.elsewhere) : "", rent: text(v.rent) };
  } catch {
    return null;
  }
}

export function writeTaxAnswers(store: Store, wallet: string, taxYear: number, a: TaxAnswers): void {
  // An answer too long to keep whole is not kept at all: a cut one would estimate a different amount next time (adversary t26).
  if (a.elsewhere.length > MAX || a.rent.length > MAX) return;
  try {
    store.setItem(key(wallet), JSON.stringify({ taxYear, scope: a.scope, elsewhere: a.scope === "elsewhere" ? a.elsewhere : "", rent: a.rent }));
  } catch {
    // Not kept: the page asks again next time, as before.
  }
}
