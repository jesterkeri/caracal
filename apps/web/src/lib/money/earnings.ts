// What the Money page's Earnings shows, read on the server: every payment the wallet's split contract recorded
// in the RPC's history window, each valued in naira at a CBN official rate, and the latest CBN rate for today.
//
// This is display, not the tax estimate. A payment made on a day CBN published no rate (a weekend or holiday) is
// valued at the latest rate CBN published before it, and the rate's own day is returned beside it, so the page
// always says which day's rate it used. The tax estimate never does this: it refuses such a day (lib/tax/pipeline.ts).
// A day CBN's list holds with no single readable rate is not passed over: the payment is not valued (rateLookup).

import { SPLIT, TOKENS } from "@/lib/stellar/config";
import { splitAddressFor } from "@/lib/stellar/split-address";
import { ChainReadError, isContractId, readSplitPayments, type ChainReader, type Coverage, type Unclassified } from "@/lib/tax/chain-payments";
import { RateSourceError, type RateTable } from "@/lib/tax/cbn-rates";
import { lagosDate, unitsToDecimal } from "@/lib/tax/pipeline";

/** A CBN rate and the Lagos day CBN published it for. */
export type DayRate = { rate: string; day: string };

export type EarningPayment = {
  id: string;
  txHash: string;
  /** Lagos calendar day, YYYY-MM-DD. */
  date: string;
  occurredAt: string;
  /** USDC, exact decimal text with 7 decimals. */
  amount: string;
  /** The part the contract put in the Goal pot, USDC decimal text. */
  goal: string;
  /** The part it put in the Tax pot, USDC decimal text. Spend got the rest. */
  tax: string;
  from: string;
  invoiceRef: string;
  /** The CBN rate it is valued at, or null when CBN published none on or before its day in the list read. */
  rate: DayRate | null;
  /** True when CBN's list could not be read, so `rate` is null for that reason and not because CBN published none (adversary d21). */
  rateUnread?: true;
  /** The Lagos day CBN's list holds with no single readable rate, which stopped the search, so `rate` is null for that reason (adversary d34). */
  rateUnclear?: string;
};

export type EarningsOutcome =
  | {
      status: "ok";
      splitContract: string;
      payments: EarningPayment[];
      /** The latest rate CBN published on or before today (Lagos), or null when none could be read. */
      today: DayRate | null;
      /** The Lagos day CBN's list holds with no single readable rate, which left `today` null (adversary d35). */
      todayUnclear?: string;
      coverage: Coverage;
      /** True when the contract's creation is in the window, so every payment it ever recorded is in `payments`. */
      complete: boolean;
      /** USDC in the split that is not a recorded payment: no tax estimate stands while it shows (Codex design R2). */
      unclassified?: Unclassified;
    }
  | { status: "no-contract"; splitContract: string; message: string }
  | { status: "unavailable"; message: string };

export type EarningsDeps = {
  chain: ChainReader;
  rateTable: () => Promise<RateTable>;
  now: () => Date;
};

/**
 * The latest CBN rate on or before `day`, looking back at most `maxDays` days. A day with no row (a weekend or holiday)
 * is passed over. A day CBN's list holds with no single readable rate (two different rates, or a rate that cannot be
 * read) stops the search: CBN did publish for it, so an earlier day's rate is not "the latest CBN published", and the
 * answer is no rate, with `unclear` naming that day, as the tax side refuses such a day (adversary d34).
 */
export function rateLookup(table: RateTable, day: string, maxDays = 10): { rate: DayRate | null; unclear?: string } {
  const t = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(t)) return { rate: null };
  for (let k = 0; k <= maxDays; k++) {
    const d = new Date(t - k * 86_400_000).toISOString().slice(0, 10);
    if (table.conflicting.has(d)) return { rate: null, unclear: d };
    const rate = table.byDate.get(d);
    if (rate !== undefined) return { rate: { rate, day: d } };
  }
  return { rate: null };
}

/** The latest single readable CBN rate on or before `day`, or null (see rateLookup). */
export function rateOnOrBefore(table: RateTable, day: string, maxDays = 10): DayRate | null {
  return rateLookup(table, day, maxDays).rate;
}

export function parseEarningsRequest(body: unknown): { ok: true; wallet: string } | { ok: false; message: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, message: "The request was not an object." };
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== "wallet")) return { ok: false, message: "The request has fields Caracal does not know." };
  if (!isContractId(b.wallet)) return { ok: false, message: "The wallet must be a Stellar contract address (it starts with C)." };
  return { ok: true, wallet: b.wallet };
}

export async function readEarnings(wallet: string, deps: EarningsDeps, networkPassphrase?: string): Promise<EarningsOutcome> {
  const splitContract = splitAddressFor(wallet, networkPassphrase);
  let read;
  try {
    read = await readSplitPayments(deps.chain, { contract: splitContract, owner: wallet, token: TOKENS.usdc, wasmHash: SPLIT.wasmHash, earlierWasmHashes: SPLIT.earlierWasmHashes, forDisplay: true });
  } catch (e) {
    if (e instanceof ChainReadError) return { status: "unavailable", message: e.message };
    throw e;
  }
  if (read.kind === "no-contract") {
    return { status: "no-contract", splitContract, message: "Caracal found no split contract for this wallet on Stellar testnet, so there are no payments to show." };
  }
  // The owner's own transfers into the split are not earnings.
  const theirs = read.payments.filter((p) => p.from !== wallet);
  let table: RateTable | null = null;
  try {
    table = await deps.rateTable();
  } catch (e) {
    if (!(e instanceof RateSourceError)) throw e;
    // Without CBN's list, no payment is valued; the page says so and shows USDC only.
  }
  const today = lagosDate(deps.now().toISOString());
  const todayOf = (t: RateTable | null, day: string): { today: DayRate | null; todayUnclear?: string } => {
    if (!t) return { today: null };
    const { rate, unclear } = rateLookup(t, day);
    return unclear ? { today: rate, todayUnclear: unclear } : { today: rate };
  };
  const valued = (t: RateTable | null, date: string): Pick<EarningPayment, "rate" | "rateUnread" | "rateUnclear"> => {
    if (!t) return { rate: null, rateUnread: true };
    const { rate, unclear } = rateLookup(t, date);
    return unclear ? { rate, rateUnclear: unclear } : { rate };
  };
  return {
    status: "ok",
    splitContract,
    payments: theirs.map((p) => {
      const date = lagosDate(p.occurredAt);
      return {
        id: p.eventId,
        txHash: p.txHash,
        date,
        occurredAt: p.occurredAt,
        amount: unitsToDecimal(p.units),
        goal: unitsToDecimal(p.goalUnits),
        tax: unitsToDecimal(p.taxUnits),
        from: p.from,
        invoiceRef: p.invoiceRef,
        ...valued(table, date),
      };
    }),
    ...todayOf(table, today),
    coverage: read.coverage,
    complete: read.created !== null,
    ...(read.unclassified ? { unclassified: read.unclassified } : {}),
  };
}
