"use client";

// What Home, Money and Profile read: the signed-in account, its passkey wallet, the split contract's pots and
// settings, the payments it recorded (valued at CBN rates, from /money/earnings), and this browser's plans. The
// wallet is found the way the split page finds it (restoreWallet): only for the account that opened it here.

import { useCallback, useEffect, useState } from "react";
import { followAccount } from "@/lib/auth/account";
import { browserStore } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { HTTPS_RPC_REQUIRED, getKit } from "@/lib/stellar/kit";
import type { LedgerReader } from "@/lib/stellar/wallet-lookup";
import type { SimulatingRpc } from "@/lib/split/chain";
import { loadSplit, type Loaded } from "@/lib/split/actions";
import { restoreWallet, type Account } from "@/lib/split/restore";
import type { EarningsOutcome } from "./earnings";
import { lagosToday } from "./derive";
import { readPlans, readTaxSeen, samePlans, writePlans, type Plans, type PlansRead, type SaveResult, type TaxSeen } from "./plans";

export const WALLET_UNCHECKED = "Caracal could not load your wallet. Check your connection and reload the page.";
export const SIGN_IN_UNCHECKED = "Caracal could not verify your sign-in. Check your connection and reload the page, or open the wallet page to sign out and in again.";

export type Who = { kind: "checking" } | { kind: "problem"; message: string } | { kind: "no-wallet"; account: Account } | { kind: "ready"; account: Account; wallet: string };
export type Earnings = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "read"; outcome: EarningsOutcome };
/**
 * `kept`: the split this same wallet last read, kept only for Money's slider while a later read of it failed or answered
 * "absent" (the read itself is shown as failed, and no pots or tabs are drawn from `kept`; adversary v12, v13, v14).
 */
export type SplitRead = { kind: "loading" } | { kind: "read"; loaded: Loaded; wallet?: string; kept?: { taxBps: number; goalBps: number } };

const EARNINGS_TIMEOUT_MS = 120_000;

/**
 * Only an estimate for this Lagos year counts: last year's tax is not held back from this year's Spend pot (adversary d1).
 * The year is the one the estimate is for (its taxYear), not the year it was made: on 1 January a fresh estimate of the
 * year before is not this year's (Codex design R2).
 */
export const thisYears = (seen: TaxSeen | null, today: string = lagosToday()): TaxSeen | null => (seen && seen.taxYear === Number(today.slice(0, 4)) ? seen : null);

async function fetchEarnings(wallet: string, signal: AbortSignal): Promise<Earnings> {
  try {
    const res = await fetch("/money/earnings", { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) });
    const body = (await res.json()) as EarningsOutcome | { error: string };
    if ("error" in body) return { kind: "failed", message: body.error };
    if (!res.ok || typeof body.status !== "string") return { kind: "failed", message: "Your payments could not be read just now." };
    return { kind: "read", outcome: body };
  } catch {
    return { kind: "failed", message: signal.aborted ? "Reading your payments took longer than 2 minutes, so Caracal stopped waiting." : "Your payments could not be read just now." };
  }
}

/** `earnings: false` skips the payments read (Profile needs only the split): `earnings` then stays loading. */
export function useMoney(opts: { earnings?: boolean } = {}) {
  const wantEarnings = opts.earnings !== false;
  const [who, setWho] = useState<Who>({ kind: "checking" });
  const [split, setSplit] = useState<SplitRead>({ kind: "loading" });
  const [earnings, setEarnings] = useState<Earnings>({ kind: "loading" });
  const [plans, setPlansState] = useState<PlansRead>({ ok: true, plans: { goals: [], gi: 0, bills: [], subs: [], sources: {} } });
  const [taxSeen, setTaxSeen] = useState<TaxSeen | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let gone = false;
    let accountMoved = false;
    let unfollow: (() => void) | undefined;
    const stale = () => gone || accountMoved;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), EARNINGS_TIMEOUT_MS);
    (async () => {
      if (!supabaseEnvOrNull()) return window.location.replace("/signin");
      const auth = supabaseBrowser().auth;
      const r = await restoreWallet({
        auth,
        getKit,
        store: browserStore,
        stale,
        onAccount: (me) => {
          unfollow = followAccount(auth, me.id, () => {
            accountMoved = true;
            window.location.reload();
          });
        },
      });
      if (!r || stale()) return;
      if (r.kind === "signed-out") return window.location.replace("/signin");
      if (r.kind === "unverified") return setWho({ kind: "problem", message: SIGN_IN_UNCHECKED });
      if (r.kind === "no-wallet") return setWho({ kind: "no-wallet", account: r.account });
      if (r.kind === "failed") {
        console.error("could not load the wallet:", r.error instanceof Error ? r.error.message : String(r.error));
        return setWho({ kind: "problem", message: r.error instanceof Error && r.error.message === HTTPS_RPC_REQUIRED ? HTTPS_RPC_REQUIRED : WALLET_UNCHECKED });
      }
      const wallet = r.wallet;
      setWho({ kind: "ready", account: r.account, wallet });
      setPlansState(readPlans(browserStore, wallet));
      setTaxSeen(thisYears(readTaxSeen(browserStore, wallet)));
      const kit = await getKit();
      // Both reads start together; the split is shown as soon as the chain answers, so the split slider never waits for
      // the payments service (up to EARNINGS_TIMEOUT_MS) (adversary v4).
      const earning = wantEarnings ? fetchEarnings(wallet, stop.signal) : Promise.resolve<Earnings>({ kind: "loading" });
      const loaded = await loadSplit(kit.rpc as unknown as LedgerReader & SimulatingRpc, wallet).catch(
        (e: unknown): Loaded => ({ kind: "error", split: "", message: `Caracal could not read the network: ${e instanceof Error ? e.message : String(e)}` }),
      );
      if (stale()) return;
      // The read is shown as it is. A failed or "absent" read of a split this wallet already read keeps that split for the
      // slider only (`kept`), never for the pots or tabs, and never for another wallet (adversary v12, v13, v14).
      setSplit((now) => {
        const before = now.kind === "read" && now.wallet === wallet ? (now.loaded.kind === "present" ? { taxBps: now.loaded.config.taxBps, goalBps: now.loaded.config.goalBps } : now.kept) : undefined;
        return { kind: "read", loaded, wallet, kept: loaded.kind === "error" || loaded.kind === "absent" ? before : undefined };
      });
      const earned = await earning;
      if (stale()) return;
      setEarnings(earned);
    })().catch((e: unknown) => {
      console.error("could not open the page:", e instanceof Error ? e.message : String(e));
      if (!stale()) setWho({ kind: "problem", message: WALLET_UNCHECKED });
    });
    return () => {
      gone = true;
      clearTimeout(timer);
      stop.abort();
      unfollow?.();
    };
  }, [round, wantEarnings]);

  // Plans changed in another tab are read again here.
  const wallet = who.kind === "ready" ? who.wallet : null;
  useEffect(() => {
    if (!wallet) return;
    const f = (e: StorageEvent) => {
      if (e.key && !e.key.endsWith(wallet)) return;
      setPlansState(readPlans(browserStore, wallet));
      setTaxSeen(thisYears(readTaxSeen(browserStore, wallet)));
    };
    window.addEventListener("storage", f);
    return () => window.removeEventListener("storage", f);
  }, [wallet]);

  /**
   * Saves new plans; false (and nothing changed on screen) when this browser did not keep them. "changed" when the stored
   * plans are no longer the ones this tab shows: another tab saved, and this one has not heard (a frozen phone tab, or one
   * restored from the back/forward cache). Nothing is written over them; the tab shows them as they are now (adversary d25).
   */
  const savePlans = useCallback(
    (next: Plans): SaveResult => {
      // Never over a record this browser could not read: that is cleared only by the page's own Clear button (adversary d9).
      if (!wallet || !plans.ok) return false;
      const now = readPlans(browserStore, wallet);
      if (!now.ok || !samePlans(now.plans, plans.plans)) {
        setPlansState(now);
        return now.ok ? "changed" : false;
      }
      if (!writePlans(browserStore, wallet, next)) return false;
      setPlansState({ ok: true, plans: next });
      return true;
    },
    [wallet, plans],
  );

  const retry = useCallback(() => {
    // A split already read stays while it is read again, so Money's split slider (and what the person set on it)
    // is not taken away by Try again; a failed or missing read goes back to loading (adversary v8).
    // A failed read that kept a split for the slider stays too, so the slider is not taken away while it is read again.
    setSplit((now) => (now.kind === "read" && (now.loaded.kind === "present" || now.kept) ? now : { kind: "loading" }));
    setEarnings({ kind: "loading" });
    setRound((n) => n + 1);
  }, []);

  return { who, split, earnings, plans, taxSeen, savePlans, retry };
}
