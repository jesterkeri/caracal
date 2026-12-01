"use client";

import { SetupBar } from "@/components/setup-steps";
import { useEffect, useState } from "react";
import { MONEY_SPLIT_HREF, SPLIT_POTS_HREF, prefillOf, splitViewOf } from "@/lib/split/prefill";
import { followAccount } from "@/lib/auth/account";
import { browserStore } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { HTTPS_RPC_REQUIRED, getKit } from "@/lib/stellar/kit";
import { NETWORK, explorerLink } from "@/lib/stellar/config";
import type { LedgerReader } from "@/lib/stellar/wallet-lookup";
import { formatUsdc, bpsText, parsePercent, parseUsdc } from "@/lib/split/amounts";
import type { SimulatingRpc } from "@/lib/split/chain";
import { POTS, type Pot } from "@/lib/split/calls";
import { POT_LABEL, changeSplit, deploySplit, loadSplit, moveBetweenPots, potBalance, withdrawToWallet, type Loaded } from "@/lib/split/actions";
import { say, type Said } from "@/lib/split/messages";
import { splitAddressFor } from "@/lib/stellar/split-address";
import { acquireWrite, clearPassed, clearUnknown, hasWriteRecord, holdOn, holdText, holdsWriteLock, passLedger, readLedger, readPastBy, recordCloseBy, STALE_TEXT } from "@/lib/split/write-guard";
import { restoreWallet, type Account } from "@/lib/split/restore";
import type { SendOutcome, WriteKit } from "@/lib/split/send";

const WALLET_UNCHECKED = "Caracal could not load your wallet. Check your connection and reload the page.";
const SIGN_IN_UNCHECKED = "Caracal could not verify your sign-in. Check your connection and reload the page, or open the wallet page to sign out and in again.";
const ARCHIVED =
  "Your split contract exists on Stellar testnet, but its data has expired and must be restored before it can be used. Caracal cannot restore it yet. Do not deploy another.";

type View =
  | { kind: "checking" }
  | { kind: "problem"; message: string }
  | { kind: "no-wallet" }
  | { kind: "ready"; wallet: string; loaded: Loaded };

type Form = {
  deployTax: string;
  deployGoal: string;
  wdPot: Pot;
  wdAmount: string;
  moveFrom: Pot;
  moveTo: Pot;
  moveAmount: string;
  newTax: string;
  newGoal: string;
};
const EMPTY_FORM: Form = { deployTax: "", deployGoal: "", wdPot: "Spend", wdAmount: "", moveFrom: "Spend", moveTo: "Goal", moveAmount: "", newTax: "", newGoal: "" };

/** `hold` marks the note a held-back write leaves, the only one a lifted hold may clear. */
type Note = { busy?: string; said?: Said; hold?: true; of?: "withdraw" | "move" };

// Reads and writes are ordered by these, not by render state (which a click can
// outrun). Each read takes a number; a write takes one when it starts. A read
// that finishes after a newer read or write began is dropped, so an older,
// slower read never puts earlier pots on screen or clears a write's note.
let readSeq = 0;
/**
 * Whether a re-read started because the pots shown are older than an earlier write is still running. One at a time:
 * on an RPC slower than the 5 s ledger poll, starting another at each new ledger dropped the one still running, so
 * none ever landed and the writes stayed disabled (adversary s23, as cash-out c36).
 */
let staleReading = false;
let writing = false;
/**
 * Told when this tab's write ends, so a copy of the page mounted while it was being sent (the person left the page and
 * came back without a reload) re-reads the pots and remembers an unknown write's closeBy (adversary s16): the page
 * that started it may be gone. `from` is that page, which handles its own write.
 */
type WriteEnd = { from: object; closeBy: number; unknown: boolean };
const writeEnded = new Set<(e: WriteEnd) => void>();
const WRITING_ELSEWHERE = "A withdrawal, move or change started on this page earlier is still being sent. Nothing new can be sent until its outcome is known; this page then reads the pots again.";

/** The larger of two ledgers, either of which may be unknown. */
const later = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
/** The ledger what is shown was read at, when the RPC said. */
const readAt = (l: Loaded | null) => (l && l.kind !== "error" ? l.ledger : null);
const STALE = STALE_TEXT;

export default function SplitPage() {
  const [view, setView] = useState<View>({ kind: "checking" });
  // The form shows only once the wallet is read, after the first render, so filling it from the link here cannot
  // differ from the server's render (lib/split/prefill.ts).
  const [form, setForm] = useState<Form>(() => (typeof window === "undefined" ? EMPTY_FORM : { ...EMPTY_FORM, ...prefillOf(window.location.search) }));
  const [note, setNote] = useState<Note>({});
  const [account, setAccount] = useState<Account | null>(null);
  // Bumped every few seconds so the hold on writes (below) is read again and lifts on its own.
  const [, setTick] = useState(0);
  // The latest ledger read while this browser holds a write record: the hold lifts once it passes the record's
  // closeBy (write-guard.ts). null until read, or when it cannot be read, and the hold then stays.
  const [seenLedger, setSeenLedger] = useState<number | null>(null);
  // The largest closeBy of an earlier write this tab has seen a record of (Codex split R4 #2). Nothing new is offered
  // until the pots shown were read at a ledger past it, even once the record is gone (another tab may remove it).
  const [guardBy, setGuardBy] = useState<number | null>(null);
  // This copy of the page, to tell its own writes from those of a copy mounted earlier (adversary s16).
  const [me] = useState<object>(() => ({}));

  useEffect(() => {
    let unfollow: (() => void) | undefined;
    let gone = false;
    let accountMoved = false;
    const stale = () => gone || accountMoved;
    (async () => {
      if (!supabaseEnvOrNull()) return window.location.replace("/signin");
      const auth = supabaseBrowser().auth;
      const r = await restoreWallet({
        auth,
        getKit,
        store: browserStore,
        stale,
        onAccount: (me) => {
          setAccount(me);
          unfollow = followAccount(auth, me.id, () => {
            accountMoved = true;
            setAccount(null);
            window.location.reload();
          });
        },
      });
      if (!r || stale()) return;
      if (r.kind === "signed-out") return window.location.replace("/signin");
      if (r.kind === "unverified") return setView({ kind: "problem", message: SIGN_IN_UNCHECKED });
      if (r.kind === "no-wallet") return setView({ kind: "no-wallet" });
      if (r.kind === "failed") {
        console.error("could not load the wallet:", r.error instanceof Error ? r.error.message : String(r.error));
        return setView({ kind: "problem", message: r.error instanceof Error && r.error.message === HTTPS_RPC_REQUIRED ? HTTPS_RPC_REQUIRED : WALLET_UNCHECKED });
      }
      const kit = await getKit();
      const loaded = await loadSplit(kit.rpc as unknown as LedgerReader & SimulatingRpc, r.wallet);
      if (stale()) return;
      setView({ kind: "ready", wallet: r.wallet, loaded });
    })().catch((e: unknown) => {
      console.error("could not open the split page:", e instanceof Error ? e.message : String(e));
      if (!stale()) setView({ kind: "problem", message: WALLET_UNCHECKED });
    });
    return () => {
      gone = true;
      unfollow?.();
    };
  }, []);

  const shownSplit = view.kind === "ready" ? splitAddressFor(view.wallet) : null;
  const shownAt = view.kind === "ready" ? readAt(view.loaded) : null;
  useEffect(() => {
    let gone = false;
    const t = setInterval(() => {
      setTick((n) => n + 1);
      const split = shownSplit;
      // Read while a record holds the buttons, while this tab still holds a write's lock (a write the network has
      // passed lets go of its lock here, so another tab is not refused until its kit call settles, adversary s13),
      // or while the pots shown are not yet read past an earlier write's closeBy.
      const stale = guardBy !== null && !(shownAt !== null && shownAt > guardBy);
      if (!split || (!hasWriteRecord(split) && !holdsWriteLock(split) && !stale)) return;
      getKit()
        .then((kit) => readLedger(kit.rpc))
        .then(async (n) => {
          // Remembered before a passed record is removed, so its closeBy still asks for a later read of the pots.
          const by = recordCloseBy(split);
          if (!gone && by !== null) setGuardBy((g) => later(g, by));
          await passLedger(split, n);
          await clearPassed(split, n);
          if (!gone) setSeenLedger(n);
        })
        .catch(() => !gone && setSeenLedger(null));
    }, 5_000);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [shownSplit, guardBy, shownAt]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const refused = (text: string, of?: Note["of"]) => setNote({ said: { tone: "bad", text }, of });

  /** Re-reads the contract from the network, keeping what was last said. */
  /** `keepNote`: keep what is said on screen unless it is a held-back write's note (a hold lifting, adversary s12). */
  async function reread(wallet: string, said?: Said, keepNote = false, of?: Note["of"]) {
    // A Refresh while a write runs would race it; the write reads afterwards itself.
    if (writing && said === undefined) return;
    const mine = ++readSeq;
    try {
      const kit = await getKit();
      const loaded = await loadSplit(kit.rpc as unknown as LedgerReader & SimulatingRpc, wallet);
      if (mine !== readSeq) return;
      setView({ kind: "ready", wallet, loaded });
      if (keepNote) setNote((n) => (n.hold ? {} : n));
      else setNote({ said, of });
    } catch (e) {
      if (mine !== readSeq) return;
      setNote({ said: { tone: "bad", text: `Caracal could not read the network: ${e instanceof Error ? e.message : String(e)}` } });
    }
  }

  /** One write: passkey, fee relay, then the chain read again (unless the outcome proves nothing changed). */
  async function run(what: string, send: (kit: WriteKit) => Promise<SendOutcome>, of?: Note["of"]) {
    if (view.kind !== "ready" || note.busy || writing) return;
    const wallet = view.wallet;
    writing = true;
    let ended: WriteEnd | null = null;
    try {
      // An earlier write that may still land, or one another tab is making, holds back every new write on
      // this split (write-guard.ts).
      // The write's last ledger is fixed from the ledger read now, before anything is signed (write-guard.ts).
      // Shown as busy meanwhile: the read can take up to 15 s, and a click then should not look ignored.
      setNote({ busy: "Checking the network", of });
      let kit: WriteKit;
      let ledger: number;
      try {
        kit = (await getKit()) as unknown as WriteKit;
        ledger = await readLedger(kit.rpc);
      } catch (e) {
        return setNote({ said: { tone: "bad", text: `Caracal could not read the Stellar network, so nothing was signed or sent. Check your connection and try again. (${e instanceof Error ? e.message : String(e)})` }, of });
      }
      setSeenLedger(ledger);
      // The pots shown must be read past every earlier write's closeBy this tab knows of (Codex split R4 #2).
      // While the record says it can still land, the guard below refuses with that reason instead.
      const need = later(guardBy, readPastBy(splitAddressFor(wallet)));
      const at = readAt(view.loaded);
      if (!holdOn(splitAddressFor(wallet), ledger).held && need !== null && !(at !== null && at > need)) return setNote({ said: { tone: "unsure", text: STALE }, hold: true });
      // The same check is made again under the lock, where another tab's write cannot end unseen (Codex split R5 #1).
      const begun = await acquireWrite(splitAddressFor(wallet), ledger, undefined, at);
      if (!begun.ok) return setNote({ said: { tone: "unsure", text: holdText(begun.hold) }, hold: true });
      const guard = begun.guard;
      // Any read already under way began before this write: it is dropped.
      readSeq++;
      setNote({ busy: "Waiting for your passkey", of });
      let outcome: SendOutcome;
      try {
        outcome = await send(guard.kit(kit));
      } catch (e) {
        outcome = { kind: "unknown", message: e instanceof Error ? e.message : String(e) };
      }
      guard.finish(outcome);
      // An unknown write may still land through its closeBy: the pots must be read past it before anything new is
      // offered, even if the poll has already removed its record because the network passed closeBy while it was
      // still being sent (adversary s15).
      // (Its record stays until the network passes closeBy; clearPassed keeps that closeBy for later pages when it goes.)
      if (outcome.kind === "unknown") setGuardBy((g) => later(g, guard.closeBy));
      // A write that went through is shown only from pots read at or after the ledger it landed in, or, when the kit
      // did not say which, past its closeBy: a lagging RPC node can still answer with the pots from before it
      // (adversary s19).
      if (outcome.kind === "done") {
        const landed = outcome.ledger;
        const after = landed !== undefined ? landed - 1 : guard.closeBy;
        // guard.finish kept it in this browser too, or kept the record when it could not (Codex split R5 #2).
        setGuardBy((g) => later(g, after));
      }
      ended = { from: me, closeBy: guard.closeBy, unknown: outcome.kind === "unknown" };
      const said = say(outcome, what);
      if (outcome.kind === "refused" || outcome.kind === "stopped") return setNote({ said, of });
      setNote({ busy: "Reading the result from the network", said, of });
      await reread(wallet, said, false, of);
    } finally {
      writing = false;
      const e = ended;
      if (e) writeEnded.forEach((f) => f(e));
    }
  }

  function deploy() {
    if (view.kind !== "ready") return;
    const tax = parsePercent(form.deployTax, "tax");
    const goal = parsePercent(form.deployGoal, "goal");
    if (!tax.ok) return refused(tax.message);
    if (!goal.ok) return refused(goal.message);
    const wallet = view.wallet;
    return run("Your split contract deployment", (kit) => deploySplit(kit, wallet, tax.value, goal.value));
  }

  function withdraw() {
    if (view.kind !== "ready" || view.loaded.kind !== "present") return;
    const amount = parseUsdc(form.wdAmount);
    if (!amount.ok) return refused(amount.message, "withdraw");
    const { wallet, loaded } = view;
    return run("Your withdrawal", (kit) => withdrawToWallet(kit, wallet, loaded.pots, form.wdPot, amount.value), "withdraw");
  }

  function move() {
    if (view.kind !== "ready" || view.loaded.kind !== "present") return;
    const amount = parseUsdc(form.moveAmount);
    if (!amount.ok) return refused(amount.message, "move");
    const { wallet, loaded } = view;
    return run("Your move between pots", (kit) => moveBetweenPots(kit, wallet, loaded.pots, form.moveFrom, form.moveTo, amount.value), "move");
  }

  function newSplit() {
    if (view.kind !== "ready" || view.loaded.kind !== "present") return;
    const tax = parsePercent(form.newTax, "tax");
    const goal = parsePercent(form.newGoal, "goal");
    if (!tax.ok) return refused(tax.message);
    if (!goal.ok) return refused(goal.message);
    const wallet = view.wallet;
    return run("Your split change", (kit) => changeSplit(kit, wallet, tax.value, goal.value));
  }

  /** The person has checked the pots after a hold on a record with no closeBy: it is cleared under the lock, then the pots read again. */
  async function checkedPots() {
    if (view.kind !== "ready" || note.busy || writing) return;
    const split = splitAddressFor(view.wallet);
    setNote({ busy: "Checking the network" });
    let ledger: number;
    try {
      ledger = await readLedger((await getKit()).rpc);
    } catch (e) {
      return setNote({ said: { tone: "bad", text: `Caracal could not read the Stellar network, so the earlier record stays. Try again. (${e instanceof Error ? e.message : String(e)})` }, hold: true });
    }
    // The ledger of this check is kept first, as the one the pots must be read past; the record stays if it cannot be.
    if (!(await clearUnknown(split, undefined, ledger - 1))) {
      return setNote({ said: { tone: "unsure", text: "Caracal could not clear the earlier record, because another tab of this browser is sending a write or this browser would not let it. Try again in a moment." }, hold: true });
    }
    // The pots must be read again, as of this ledger or later, before anything new is offered.
    setGuardBy((g) => later(g, ledger - 1));
    setSeenLedger(ledger);
    setNote({});
  }

  const busy = note.busy !== undefined;
  // Which part of the page this link opened (lib/split/prefill.ts splitViewOf). It only shows or hides parts with CSS,
  // on markup drawn after the wallet is read, so the server's render cannot differ; every write and guard is unchanged.
  const pageView = typeof window === "undefined" ? "split" : splitViewOf(window.location.search ?? "");
  // The confirm view offers the passkey only for a split that can be saved (NewSplit says why when it cannot).
  const newOk = (() => {
    if (pageView !== "confirm") return true;
    const t = parsePercent(form.newTax, "tax");
    const g = parsePercent(form.newGoal, "goal");
    return t.ok && g.ok && t.value + g.value <= 10_000;
  })();
  // This tab is sending a write this copy of the page did not start (it was mounted again while it was sent).
  const writingElsewhere = writing && !busy;
  const loaded = view.kind === "ready" ? view.loaded : null;
  // Read from storage on every render (not remembered), so a write in another tab or before a reload counts.
  // Rendering only reads the record: it never writes or removes it (Codex split R4 #1).
  const readySplit = view.kind === "ready" && loaded?.kind !== "error" ? splitAddressFor(view.wallet) : null;
  const hold = readySplit ? holdOn(readySplit, seenLedger) : ({ held: false } as const);
  // A kept record's closeBy, or the ledger a write that ended asks the pots to be read past, kept in this browser so a
  // reload or another tab still gates its first read (adversary s20).
  const seenBy = readySplit ? readPastBy(readySplit) : null;
  const mustPass = later(guardBy, seenBy);
  const shownLedger = readAt(loaded);
  const stale = !hold.held && mustPass !== null && !(shownLedger !== null && shownLedger > mustPass);
  const blocked = busy || hold.held || stale || writingElsewhere;
  // A message that sends the person to the pots (a hold, a stale read, a write from another copy of this page, an
  // outcome Caracal could not confirm) keeps the pots and their Refresh on screen in every view (adversary v1).
  const keepPots = hold.held || stale || writingElsewhere || note.said?.tone === "unsure";
  // When a hold lifts, the pots are read again (as of a ledger past closeBy) and its note goes: a write that landed
  // after the write's own re-read is then on screen before the person repeats it (adversary s11, Codex split R4 #2).
  const readyWallet = view.kind === "ready" ? view.wallet : null;
  useEffect(() => {
    if (!stale || !readyWallet || seenLedger === null || mustPass === null || seenLedger <= mustPass) return;
    const t = setTimeout(() => {
      if (staleReading) return;
      staleReading = true;
      void reread(readyWallet, undefined, true).finally(() => (staleReading = false));
    }, 0);
    return () => clearTimeout(t);
  }, [stale, seenLedger, mustPass, readyWallet]);

  // A record seen while rendering is remembered, so its closeBy still counts once the record is gone.
  useEffect(() => {
    if (seenBy === null || (guardBy !== null && seenBy <= guardBy)) return;
    const t = setTimeout(() => setGuardBy((g) => later(g, seenBy)), 0);
    return () => clearTimeout(t);
  }, [seenBy, guardBy]);
  // A write this tab sent from a copy of the page mounted earlier has ended: the pots are read again here too.
  useEffect(() => {
    if (!readyWallet) return;
    const f = (e: WriteEnd) => {
      if (e.from === me) return;
      if (e.unknown) setGuardBy((g) => later(g, e.closeBy));
      void reread(readyWallet, undefined, true);
    };
    writeEnded.add(f);
    return () => {
      writeEnded.delete(f);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyWallet, me]);
  // Once nothing holds and the pots are read past closeBy, a held-back write's note goes (never a failure, adversary s12).
  const lifted = !hold.held && !stale;
  useEffect(() => {
    if (!lifted) return;
    const t = setTimeout(() => setNote((n) => (n.hold ? {} : n)), 0);
    return () => clearTimeout(t);
  }, [lifted]);

  // The busy line and the outcome, shown beside the form whose button caused them (`of`), or at the foot of the page.
  const noteFor = (where: Note["of"]) =>
    note.of === where && (
      <>
        {note.busy && <p className="small muted">{note.busy}...</p>}
        {note.said && (
          <div className={`msg flex flex-col gap-1 ${note.said.tone === "good" ? "msg-good" : note.said.tone === "bad" ? "msg-bad" : "msg-unsure"}`}>
            <p>{note.said.text}</p>
            {note.said.hash && (
              <a className="link self-start link-current" href={explorerLink("tx", note.said.hash)}>
                Transaction on Stellar testnet (fee paid by the sponsor)
              </a>
            )}
          </div>
        )}
      </>
    );

  return (
    <main className="page" id="main" tabIndex={-1}>
      <SetupBar step={2} done={view.kind === "ready" && view.loaded.kind === "present"} />
      <h1 className="h1">Your split</h1>
      <p className="lead">
        Each payment you receive is divided on Stellar testnet into three pots, Tax, Goal and Spend, by a contract that only your passkey can move money out of.
        Caracal pays the network fee and can never move your money.
      </p>
      {account && (
        <p className="small muted">
          Signed in as <strong>{account.email ?? "your Google account"}</strong>. <a className="link" href="/wallet">Your wallet</a>
        </p>
      )}

      {view.kind === "checking" && <p className="small muted">Checking for your wallet...</p>}
      {view.kind === "problem" && <p className="msg msg-bad">{view.message}</p>}
      {view.kind === "no-wallet" && (
        <p className="msg msg-info">
          This browser has no wallet open for your account. <a className="link" href="/wallet">Open or create your wallet</a> first, then come back.
        </p>
      )}

      {view.kind === "ready" && loaded?.kind === "error" && (
        <div className="flex flex-col gap-3">
          <p className="msg msg-bad">{loaded.message}</p>
          <button className="btn btn-secondary btn-sm self-start" disabled={busy || writingElsewhere} onClick={() => reread(view.wallet)}>
            Try again
          </button>
        </div>
      )}
      {loaded?.kind === "archived" && <p className="msg msg-bad">{ARCHIVED}</p>}

      {view.kind === "ready" && loaded?.kind === "absent" && (
        <section className="card">
          <h2 className="h2">Set up your split</h2>
          <p className="small muted">
            No split contract was found for your wallet on Stellar testnet. Choose how each payment is divided. Spend is always what is left, so rounding is never lost. You can change this later.
            If you deployed one before and its data has expired, the deployment is stopped before it is sent, so nothing is made twice.
          </p>
          <label className="field">
            Tax pot, percent of each payment
            <input className="input" inputMode="decimal" placeholder="for example 10" value={form.deployTax} onChange={(e) => set("deployTax", e.target.value)} />
          </label>
          <label className="field">
            Goal pot, percent of each payment
            <input className="input" inputMode="decimal" placeholder="for example 15" value={form.deployGoal} onChange={(e) => set("deployGoal", e.target.value)} />
          </label>
          <button className="btn btn-primary btn-block" disabled={blocked} onClick={deploy}>
            Deploy my split contract with my passkey
          </button>
          <p className="small muted lead-7">
            Your wallet deploys it at a fixed address, <span className="addr addr-box addr-inline">{loaded.split}</span>, so it cannot be deployed twice. Caracal pays the fee.
          </p>
          <button className="btn btn-secondary btn-sm self-start" disabled={busy || writingElsewhere} onClick={() => reread(view.wallet)}>
            Check again
          </button>
        </section>
      )}

      {view.kind === "ready" && loaded?.kind === "present" && (
        <div className={`flex flex-col gap-6 split-v-${pageView}`}>
          <section className="card split-summary">
            <h2 className="h2">Your split</h2>
            <p className="small muted">
              New payments split {bpsText(loaded.config.taxBps)}% to Tax, {bpsText(loaded.config.goalBps)}% to Goal and the rest ({bpsText(10_000 - loaded.config.taxBps - loaded.config.goalBps)}%) to Spend.
            </p>
            <a className="btn btn-primary btn-block split-leave" href={MONEY_SPLIT_HREF}>
              Change your split
            </a>
            <p className="small muted split-leave">You set it with a slider on Money, then confirm it with your passkey. Money already in your pots stays where it is.</p>
            <p className="small split-leave">
              <a className="link" href={SPLIT_POTS_HREF}>
                Withdraw or move money between pots
              </a>
            </p>
          </section>

          <section className={`card split-pots${keepPots ? " split-keep" : ""}`}>
            <h2 className="h2">Your pots (USDC)</h2>
            <ul className="kv">
              {POTS.map((p) => (
                <li key={p} className="kv-row [&>:first-child]:text-(color:--c-muted)">
                  <span>{POT_LABEL[p]}</span>
                  <span className="kv-v num font-mono">{formatUsdc(potBalance(loaded.pots, p))}</span>
                </li>
              ))}
            </ul>
            <p className="small muted">
              New payments split {bpsText(loaded.config.taxBps)}% to Tax, {bpsText(loaded.config.goalBps)}% to Goal and the rest ({bpsText(10_000 - loaded.config.taxBps - loaded.config.goalBps)}%) to Spend.
            </p>
            <p className="small muted">
              Contract:{" "}
              <a className="link addr" href={explorerLink("contract", loaded.split)}>
                {loaded.split}
              </a>
            </p>
            <button className="btn btn-secondary btn-sm self-start" disabled={busy || writingElsewhere} onClick={() => reread(view.wallet)}>
              Refresh
            </button>
          </section>

          {/* split-manage: hidden while this page is a setup step (globals.css); nothing to withdraw, move or change yet */}
          <section className="card split-manage split-wd">
            <h2 className="h2">Withdraw to your wallet</h2>
            <label className="field">
              From pot
              <select className="select" value={form.wdPot} onChange={(e) => set("wdPot", e.target.value as Pot)}>
                {POTS.map((p) => (
                  <option key={p} value={p}>
                    {POT_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Amount in USDC
              <input className="input" inputMode="decimal" placeholder="25.00" value={form.wdAmount} onChange={(e) => set("wdAmount", e.target.value)} />
            </label>
            <p className="small muted lead-7">
              Goes to your own wallet <span className="addr addr-box addr-inline">{view.wallet}</span>.
            </p>
            <button className="btn btn-primary btn-block" disabled={blocked} onClick={withdraw}>
              Withdraw with my passkey
            </button>
            {noteFor("withdraw")}
          </section>

          <section className="card scroll-mt-20 split-manage split-mv" id="move">
            <h2 className="h2">Move between pots</h2>
            <label className="field">
              From
              <select className="select" value={form.moveFrom} onChange={(e) => set("moveFrom", e.target.value as Pot)}>
                {POTS.map((p) => (
                  <option key={p} value={p}>
                    {POT_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              To
              <select className="select" value={form.moveTo} onChange={(e) => set("moveTo", e.target.value as Pot)}>
                {POTS.map((p) => (
                  <option key={p} value={p}>
                    {POT_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Amount in USDC
              <input className="input" inputMode="decimal" placeholder="5.00" value={form.moveAmount} onChange={(e) => set("moveAmount", e.target.value)} />
            </label>
            <button className="btn btn-primary btn-block" disabled={blocked} onClick={move}>
              Move with my passkey
            </button>
            {noteFor("move")}
          </section>

          <section className="card scroll-mt-20 split-manage split-ch" id="change">
            <h2 className="h2">Confirm your new split</h2>
            <NewSplit now={loaded.config} tax={form.newTax} goal={form.newGoal} />
            <p className="small muted">This applies to payments that arrive after the change. Money already in the pots stays where it is. Your passkey signs it, and Caracal pays the fee.</p>
            <button className="btn btn-primary btn-block" disabled={blocked || (pageView === "confirm" && !newOk)} onClick={newSplit}>
              Change split with my passkey
            </button>
            <a className="link small self-start" href={MONEY_SPLIT_HREF}>
              Back to the slider
            </a>
          </section>
        </div>
      )}

      {!busy && hold.held && <p className="msg msg-unsure">{holdText(hold)}</p>}
      {!busy && hold.held && hold.reason === "unknown-expiry" && (
        <button className="btn btn-secondary btn-sm self-start" onClick={checkedPots}>
          I have checked the pots
        </button>
      )}
      {writingElsewhere && <p className="msg msg-unsure">{WRITING_ELSEWHERE}</p>}
      {!busy && stale && note.said?.text !== STALE && <p className="msg msg-unsure">{STALE}</p>}
      {/* A withdraw's or move's note is drawn in its card; when the cards are not drawn (the pots could not be read after
          the write), it is drawn here, so what was said is never lost (adversary u2). */}
      {noteFor(view.kind === "ready" && view.loaded.kind === "present" ? undefined : note.of)}
      <p className="small muted">Network: Stellar {NETWORK.name}.</p>
    </main>
  );
}

/** The split as it is and as the person set it on the slider, side by side: what the passkey is asked to sign. */
function NewSplit({ now, tax, goal }: { now: { taxBps: number; goalBps: number }; tax: string; goal: string }) {
  const t = parsePercent(tax, "tax");
  const g = parsePercent(goal, "goal");
  if (!t.ok || !g.ok) return <p className="msg msg-bad">{!t.ok ? t.message : !g.ok ? g.message : ""} Go back to the slider and set it again.</p>;
  if (t.value + g.value > 10_000) return <p className="msg msg-bad">Tax and goal together cannot be more than 100%. Go back to the slider and set it again.</p>;
  const rows: [string, number, number][] = [
    ["Tax", now.taxBps, t.value],
    ["Goal", now.goalBps, g.value],
    ["Spend", 10_000 - now.taxBps - now.goalBps, 10_000 - t.value - g.value],
  ];
  return (
    <ul className="kv" aria-label="Your split now and after the change">
      {rows.map(([name, was, will]) => (
        <li key={name} className="kv-row [&>:first-child]:text-(color:--c-muted)">
          <span>{name}</span>
          <span className="kv-v num">
            {bpsText(was)}% <span aria-hidden="true">&rarr;</span>
            <span className="sr-only"> becomes </span> <b>{bpsText(will)}%</b>
          </span>
        </li>
      ))}
    </ul>
  );
}
