"use client";

import { useEffect, useRef, useState } from "react";
import "@/styles/design/profile.css";
import "@/styles/design/invoices.css";
import "@/styles/design/money.css";
import "@/styles/design/cashout.css";
import "@/styles/design/bridge-money.css";
import { Ic } from "@/components/design/parts";
import { CashBack, CashCat } from "@/components/design/money-parts";
import type { contract } from "@stellar/stellar-sdk";
import { followAccount, readSignInState } from "@/lib/auth/account";
import { browserStore, mayRestoreWallet } from "@/lib/auth/wallet-binding";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { HTTPS_RPC_REQUIRED, getKit } from "@/lib/stellar/kit";
import { explorerLink } from "@/lib/stellar/config";
import { fromStroops } from "@/lib/anchor/amount";
import { CASHOUT_ASSET, SIMULATION_NOTE, STAMP_DUTY_NOTE } from "@/lib/anchor/config";
import { AnchorError, messageOf } from "@/lib/anchor/errors";
import { beginCashout, sendToAnchor, type SendDeps } from "@/lib/anchor/flow";
import { FINAL_STATUSES, loadInfo, loadTransaction, previewWithdraw, statusText, type AnchorTxn, type WithdrawInfo } from "@/lib/anchor/sep24";
import { loadToml, type AnchorToml } from "@/lib/anchor/toml";
import { acquireSend, anchorReceived, cannotGuard, clearUnknown, holdText, holdsSendLock, passLedger, readLedger, readPastBy, sendHold, STALE_TEXT, type Hold } from "@/lib/anchor/send-guard";
import { buildAnchorTransfer, paymentFor, readUsdcBalance } from "@/lib/anchor/transfer";

type Kit = Awaited<ReturnType<typeof getKit>>;
type Boot =
  | { kind: "loading" }
  | { kind: "no-wallet" }
  | { kind: "error"; message: string }
  | { kind: "ready"; wallet: string };
type Phase = "preview" | "starting" | "form" | "confirm" | "sending" | "watching";
type Session = { token: string; id: string; url: string };

const POLL_MS = 3000;
const RESTORE_MS = 20_000;

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** The unit an anchor amount is in: USDC when the anchor names Circle testnet USDC or no asset, else its own id. */
/** Whether the anchor asks for Circle testnet USDC (or names no asset): the only payment the page can make. */
function paidInUsdc(txn: { amountInAsset?: string | null }): boolean {
  return txn.amountInAsset == null || txn.amountInAsset === CASHOUT_ASSET.id;
}

function assetLabel(asset: string | null | undefined): string {
  return asset == null || asset === CASHOUT_ASSET.id ? "USDC" : `(in ${asset})`;
}

/** The unit of what arrives: a currency code for an iso4217 id, USDC for the cash-out asset, else the anchor's id (adversary c24). */
function payoutUnit(asset: string | null | undefined): string {
  if (asset == null) return "unit not stated";
  if (asset === CASHOUT_ASSET.id) return "USDC";
  const iso = /^iso4217:([A-Z]{3})$/.exec(asset);
  return iso ? iso[1] : `in ${asset}`;
}

/**
 * What the person confirms on the confirm screen: where the payment goes (the anchor's account and memo) and
 * the anchor's quote (the amount it wants and in what, its fee and in what, and what arrives). Send is refused
 * when any of it changed after it was shown (c5 for the account and memo, adversary c11 for the quote).
 */
function payTo(t: AnchorTxn): string {
  return JSON.stringify([
    t.withdrawAnchorAccount ?? null,
    t.withdrawMemoType ?? null,
    t.withdrawMemo ?? null,
    t.amountIn ?? null,
    t.amountInAsset ?? null,
    t.feeTotal ?? null,
    t.feeAsset ?? null,
    t.amountOut ?? null,
    t.amountOutAsset ?? null,
  ]);
}

/** Why Send would refuse this record (paymentFor's own text), or null when it would pay it. */
function unpayable(t: AnchorTxn, confirmed: bigint | null): string | null {
  if (confirmed === null) return "Caracal lost the amount you confirmed, so it cannot pay this cash-out, and this page sent nothing. Start again.";
  try {
    paymentFor(t, confirmed);
    return null;
  } catch (e) {
    return e instanceof AnchorError ? e.message : "Caracal cannot pay this cash-out as the anchor asks, and this page sent nothing. Start again.";
  }
}

/** After the kit's send settled, how long an unconfirmed payment can still land (see unknownWaiting). */
const LAND_WINDOW_MS = 90_000;
/** How long Send waits to read the balance at the press before sending without it (adversary c19). */
const BALANCE_AT_SEND_MS = 10_000;
/** How often the balance is read again while the landing advice, which says it was read just now, is shown. */
const BALANCE_AGAIN_MS = 30_000;
/** The larger of two ledgers, either of which may be unknown. */
const later = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
// Says nothing about whether an earlier payment can still land: after a confirmed payment or the person's check of a
// record with no closeBy, nothing on this screen proves that (as split adversary s21).
const STALE = STALE_TEXT;

/** Statuses whose text tells the person to open the anchor's form. */
const FORM_STATUSES = new Set(["pending_user", "pending_trust"]);
/** Non-final statuses where waiting is the right thing and the status text says so. */
const WAIT_STATUSES = new Set(["pending_user_transfer_start", "pending_user_transfer_complete", "pending_anchor", "pending_stellar", "pending_external", ...FORM_STATUSES]);

/** Closes the anchor's popup. A stand-in window whose close() throws (a sandboxed frame, an in-app browser) must not stop the caller (adversary c37). */
function closePopup(popup: Window | null) {
  try {
    popup?.close();
  } catch {
    // the popup stays open; the page goes on
  }
}

/**
 * Points the popup at the anchor's form, or says why it could not (null when it did). A stand-in window whose
 * `closed` cannot be read or whose navigation throws (a sandboxed frame, an in-app browser) is a blocked popup:
 * the withdrawal the anchor just started goes on, with the form's link (adversary c40).
 */
function pointPopup(popup: Window | null, url: string): "closed" | "blocked" | null {
  if (!popup) return "blocked";
  try {
    if (popup.closed) return "closed";
    popup.location.href = url;
    return null;
  } catch {
    closePopup(popup);
    return "blocked";
  }
}

export default function CashoutPage() {
  const [boot, setBoot] = useState<Boot>({ kind: "loading" });
  const [toml, setToml] = useState<AnchorToml | null>(null);
  const [info, setInfo] = useState<WithdrawInfo | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [amountText, setAmountText] = useState("");
  const [phase, setPhase] = useState<Phase>("preview");
  const [session, setSession] = useState<Session | null>(null);
  // Why the anchor's form is not in the pop-up: the browser refused to open one, or the person closed it.
  const [popupNote, setPopupNote] = useState<"blocked" | "closed" | null>(null);
  const [confirmed, setConfirmed] = useState<bigint | null>(null);
  const [txn, setTxn] = useState<AnchorTxn | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pollNote, setPollNote] = useState<string | null>(null);
  const [sentHash, setSentHash] = useState<string | null>(null);
  /** A send whose outcome is unknown, with or without a hash: the anchor's status decides (adversary c13, c14). */
  const [unknownSend, setUnknownSend] = useState(false);
  /** The send was confirmed on chain (not merely given a hash). */
  const [sendConfirmed, setSendConfirmed] = useState(false);
  /** The outcome was unknown while the kit's send had not settled, and it still has not, LAND_WINDOW_MS later. */
  const [stalled, setStalled] = useState(false);
  /** When the kit's signAndSubmit for this page's send settled (resolved or threw), on Date.now(). */
  const [sendSettledAt, setSendSettledAt] = useState<number | null>(null);
  /** The USDC balance shown when Send was pressed, to compare with after an unknown send. */
  const [balanceBeforeSend, setBalanceBeforeSend] = useState<bigint | null>(null);
  /** LAND_WINDOW_MS has passed since sendSettledAt (set by a timer, see unknownWaiting). */
  const [landingOver, setLandingOver] = useState(false);
  /**
   * The latest ledger read while an earlier payment holds this wallet: the hold lifts once it passes the
   * payment's closeBy (send-guard.ts). null until read, or when it cannot be read, and the hold then stays.
   */
  const [seenLedger, setSeenLedger] = useState<number | null>(null);
  /** LAND_WINDOW_MS has passed since the send settled; landingOver also waits for the hold to lift (see below). */
  const [windowOver, setWindowOver] = useState(false);
  // Kept last of the states: tests set the states above by position.
  // The text of a refusal because an earlier payment may still land: shown only while that hold holds (adversary c31).
  const [heldText, setHeldText] = useState<string | null>(null);
  // The text of an unknown send's outcome: shown only while that payment may still land (adversary c32).
  const [unknownText, setUnknownText] = useState<string | null>(null);
  // The ledger the balance shown was read at, and one it must be read past after the person cleared a record with
  // no closeBy (ported from Codex split R4 #2). While a record the network has passed is kept, no cash-out starts or
  // sends until the balance was read past its closeBy. A record removed means a certain outcome (the anchor received
  // the payment, or it was proven sent or not sent), so its closeBy is not remembered.
  const [guardBy, setGuardBy] = useState<number | null>(null);
  const [balanceAt, setBalanceAt] = useState<number | null>(null);
  const kitRef = useRef<Kit | null>(null);
  const popupRef = useRef<Window | null>(null);
  // One send per anchor transaction: set the moment the passkey prompt is asked for.
  const sendingFor = useRef<string | null>(null);
  // The newest record from the anchor, read the moment Send is pressed.
  const txnRef = useRef<AnchorTxn | null>(null);
  /** The account and memo on screen when the person reached the confirm step (or last confirmed again). */
  const seenRef = useRef<string | null>(null);
  const walletRef = useRef<string | null>(null);
  const balanceRead = useRef(0);
  /** The newest balance read started, which an older one superseded by it waits for. */
  const balancePending = useRef<Promise<void>>(Promise.resolve());
  /** A balance read started because the shown one predates an earlier payment's closeBy is still running. */
  const staleRead = useRef(false);

  // The wallet's USDC balance, read again whenever it may have changed. A slow
  // older read never overwrites a newer one, and a failed read shows "not available"
  // rather than an old number the preview would check against.
  // Resolves once a balance at least as new as this read is on screen: this read's, or, when a newer read superseded
  // it, that one's. A caller that says "read just now" after it must not be speaking of an older figure still shown
  // while the newer read is outstanding (adversary c36).
  function refreshBalance(): Promise<void> {
    const kit = kitRef.current;
    const wallet = walletRef.current;
    if (!kit || !wallet) return Promise.resolve();
    const mine = ++balanceRead.current;
    let at: number | null = null;
    const read: Promise<void> = readUsdcBalance(wallet, kit.rpc, (l) => (at = l)).then((b) => {
      if (mine !== balanceRead.current) return balancePending.current;
      setBalance(b);
      setBalanceAt(b === null ? null : at);
    });
    balancePending.current = read;
    return read;
  }

  // The wallet: restored only for the signed-in account that created or connected it.
  useEffect(() => {
    let gone = false;
    let unfollow: (() => void) | undefined;
    (async () => {
      if (!supabaseEnvOrNull()) return window.location.replace("/signin");
      const auth = supabaseBrowser().auth;
      const now = await readSignInState(auth);
      if (now.kind === "signed-out") return window.location.replace("/signin");
      if (now.kind === "unverified") throw new Error("the sign-in could not be verified");
      unfollow = followAccount(auth, now.id, () => window.location.reload());
      const kit = await within(getKit(), RESTORE_MS);
      kitRef.current = kit;
      if (!(await mayRestoreWallet(browserStore, kit, now.id))) return gone ? undefined : setBoot({ kind: "no-wallet" });
      const r = await within(kit.connectWallet(), RESTORE_MS);
      if (gone) return;
      if (!r) return setBoot({ kind: "no-wallet" });
      walletRef.current = r.contractId;
      setBoot({ kind: "ready", wallet: r.contractId });
      // The anchor's details and the wallet's balance: each failure is named on its own.
      loadToml()
        .then(async (t) => {
          setToml(t);
          setInfo(await loadInfo(t.transferServer));
        })
        .catch((e: unknown) => !gone && setInfoError(e instanceof AnchorError ? e.message : "Caracal could not read the test anchor's cash-out details. Reload the page to try again."));
      refreshBalance();
    })().catch((e: unknown) => {
      console.error("could not open the cash-out page:", messageOf(e));
      if (gone) return;
      const message = messageOf(e) === HTTPS_RPC_REQUIRED ? HTTPS_RPC_REQUIRED : "Caracal could not load your wallet. Check your connection and reload the page.";
      setBoot({ kind: "error", message });
    });
    return () => {
      gone = true;
      unfollow?.();
    };
  }, []);

  const wallet = boot.kind === "ready" ? boot.wallet : null;
  // Watch the anchor's record of the withdrawal. The anchor's status is the truth.
  useEffect(() => {
    if (!session || !toml || !["form", "confirm", "sending", "watching"].includes(phase)) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const t = await loadTransaction(toml.transferServer, session.token, session.id);
        if (stop) return;
        setPollNote(null);
        txnRef.current = t;
        setTxn(t);
        // A "may still go through" warning from the send is settled once the anchor says it finished, and the
        // record holding back a new cash-out goes: the anchor received the payment, so its outcome is certain.
        if (t.status === "completed" || t.status === "refunded") {
          setProblem(null);
          if (wallet) void anchorReceived(wallet, t.id);
        }
        if (phase === "form" && t.status === "pending_user_transfer_start") {
          seenRef.current = payTo(t);
          setPhase("confirm");
          closePopup(popupRef.current);
        }
        if (FINAL_STATUSES.has(t.status)) return;
      } catch (e) {
        if (stop) return;
        setPollNote(e instanceof AnchorError ? e.message : "Caracal could not read the anchor's status.");
        if (e instanceof AnchorError && e.message.startsWith("The anchor no longer accepts")) return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [phase, session, toml, wallet]);

  // The balance changes when the anchor's status changes (the USDC arrives, a refund lands).
  useEffect(() => {
    if (txn) refreshBalance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txn?.status]);

  const preview = info ? previewWithdraw(amountText, info, balance) : null;

  /**
   * Whether the balance shown was read before an earlier payment of this wallet could no longer land: nothing new
   * starts or sends then (read fresh, so a click that outruns a render still sees another tab's record).
   */
  function balanceStale(w: string): boolean {
    // The record's closeBy, or the ledger kept after a payment's record went, so another tab or a reload counts (Codex cash-out R2).
    const need = later(guardBy, readPastBy(w));
    return need !== null && !(balanceAt !== null && balanceAt > need);
  }

  /** The person has checked their balance after a hold on a record with no closeBy: it is cleared under the lock. */
  async function checkedBalance() {
    const kit = kitRef.current;
    if (boot.kind !== "ready" || !kit) return;
    let ledger: number;
    try {
      ledger = await readLedger(kit.rpc);
    } catch {
      return setProblem("Caracal could not read the Stellar network, so the earlier record stays. Check your connection and try again.");
    }
    // The ledger of this check is kept first, as the one the balance must be read past; the record stays if it cannot be.
    if (!(await clearUnknown(boot.wallet, undefined, ledger - 1))) {
      return setProblem("Caracal could not clear the earlier record, because another tab of this browser is sending a payment or this browser would not let it. Try again in a moment.");
    }
    // The balance must be read again, as of this ledger or later, before a cash-out is offered.
    setGuardBy((g) => later(g, ledger - 1));
    setSeenLedger(ledger);
    setProblem(null);
  }

  /** Refuses with the hold's text; one about an earlier payment is remembered, so it goes once the hold lifts. */
  function refuseHeld(h: Parameters<typeof holdText>[0]) {
    const t = holdText(h);
    setHeldText(h.reason === "earlier-send" ? t : null);
    setProblem(t);
  }

  async function start() {
    const kit = kitRef.current;
    if (boot.kind !== "ready" || !kit || !toml || !preview?.ok) return;
    // An earlier payment from this browser (this page before a reload, or another tab) may still land.
    const held = sendHold(boot.wallet, seenLedger);
    if (held.held) return refuseHeld(held);
    if (balanceStale(boot.wallet)) return setProblem(STALE);
    // A browser that could not guard the payment would only be refused at Send, after the sign-in and the anchor's
    // form: refuse before anything starts (adversary c30).
    const cannot = cannotGuard(boot.wallet);
    if (cannot) return setProblem(holdText(cannot));
    setProblem(null);
    setPopupNote(null);
    setPhase("starting");
    // The popup is opened now, inside the click, so the browser allows it. It
    // is pointed at the anchor's form once the anchor has started the withdrawal.
    // A browser may throw here rather than return null (a sandboxed frame, an in-app browser): that is a blocked
    // popup too, and the form's link below is the way on (adversary c36).
    try {
      popupRef.current = window.open("", "caracal-anchor", "popup,width=480,height=760");
    } catch {
      popupRef.current = null;
    }
    // The popup is about to show the anchor's own site: it gets no handle back to this page.
    // ("noopener" in the features would make window.open return null, and the popup could not be pointed at the form.)
    if (popupRef.current) {
      try {
        popupRef.current.opener = null;
      } catch {
        // a browser that refuses this keeps the popup as it is
      }
    }
    try {
      const r = await beginCashout(boot.wallet, toml, preview.amount, {
        fetchFn: (input, init) => fetch(input, init),
        signAuthEntry: (entry, options) => kit.signAuthEntry(entry, options),
        latestLedger: async () => (await kit.rpc.getLatestLedger()).sequence,
      });
      setConfirmed(preview.amount);
      setSession(r);
      setPopupNote(pointPopup(popupRef.current, r.url));
      setPhase("form");
    } catch (e) {
      closePopup(popupRef.current);
      setProblem(e instanceof AnchorError ? e.message : "Something went wrong starting the cash-out. Nothing was sent.");
      setPhase("preview");
    }
  }

  async function send() {
    const kit = kitRef.current;
    if (boot.kind !== "ready" || !kit || !txn || confirmed === null || sendingFor.current === txn.id) return;
    // The anchor refused this session: the record on screen can no longer be followed, so it is not paid (adversary c13).
    if (lostSession) return;
    if (!toml || !session) return;
    // The record on screen is what the person is confirming. When the poll has put a changed one there since this
    // step was reached, Send is refused once and that one becomes what the anchor must still answer, at the press
    // and just before the passkey: otherwise an anchor flapping back to the first terms was paid on those, not on
    // the ones on screen (adversary c42).
    if (seenRef.current !== payTo(txn)) {
      seenRef.current = payTo(txn);
      setProblem("The anchor changed the account, memo or quote after you looked at it. Nothing was sent. Check the details above and confirm again.");
      return;
    }
    sendingFor.current = txn.id;
    // From the press on, the page is sending: "Start again" goes at once, not only once the payment is built,
    // or pressing it during the ledger read left the page with no record and no control (adversary c28).
    setPhase("sending");
    // The balance at the press, read now: the last one on screen may predate USDC that arrived since, and the
    // landing advice compares against it (adversary c19). A failed or slow read leaves it unknown, and the advice
    // then says to check the wallet's history instead. Started before anything else is awaited.
    const balanceAtPress = within(readUsdcBalance(boot.wallet, kit.rpc), BALANCE_AT_SEND_MS).catch(() => null);
    // The account, memo and quote the person was shown must be the ones the anchor still has, so its record is read
    // again now: the poll's last record may be minutes old while the anchor's status cannot be read, and the anchor
    // may have changed its terms meanwhile (adversary c36). If it cannot be read, nothing is paid.
    let latest: AnchorTxn;
    try {
      latest = await loadTransaction(toml.transferServer, session.token, session.id);
    } catch (e) {
      sendingFor.current = null;
      setProblem(`Caracal could not read the anchor's latest record of this withdrawal, so it cannot check the account, memo and quote, and nothing was sent.${e instanceof AnchorError ? ` ${e.message}` : ""} Try again in a moment.`);
      setPhase("confirm");
      return;
    }
    txnRef.current = latest;
    // The comparison is with what was on screen when the person reached this step, not with the record the poll last wrote.
    if (seenRef.current !== payTo(latest)) {
      sendingFor.current = null;
      seenRef.current = payTo(latest);
      setTxn(latest);
      setProblem("The anchor changed the account, memo or quote after you looked at it. Nothing was sent. Check the details above and confirm again.");
      setPhase("confirm");
      return;
    }
    if (latest.id !== txn.id || latest.status !== "pending_user_transfer_start") {
      sendingFor.current = null;
      setTxn(latest);
      setProblem("The anchor is no longer waiting for this payment, so nothing was sent. Its status is shown below.");
      setPhase("confirm");
      return;
    }
    // The payment's last ledger is fixed from the ledger read now, before the passkey is asked (send-guard.ts).
    let ledger: number;
    try {
      ledger = await readLedger(kit.rpc);
    } catch {
      sendingFor.current = null;
      setProblem("Caracal could not read the Stellar network, so nothing was sent. Check your connection and try again.");
      setPhase("confirm");
      return;
    }
    setSeenLedger(ledger);
    // The balance shown must be read past every earlier payment's closeBy this tab knows of (ported from Codex split
    // R4 #2). While the record says it can still land, the guard below refuses with that reason instead.
    if (!sendHold(boot.wallet, ledger).held && balanceStale(boot.wallet)) {
      sendingFor.current = null;
      setProblem(STALE);
      setPhase("confirm");
      return;
    }
    // Recorded in this browser before the passkey is asked, so a reload, a crash or another tab cannot start a
    // second payment while this one may still land (Codex cash-out R1 #1, send-guard.ts).
    // The balance check above is made again under the lock, where another tab's payment cannot end unseen (Codex cash-out R2).
    const begun = await acquireSend(boot.wallet, latest.id, ledger, undefined, balanceAt);
    if (!begun.ok) {
      sendingFor.current = null;
      refuseHeld(begun.hold);
      setPhase("confirm");
      return;
    }
    const guard = begun.guard;
    setProblem(null);
    // Each attempt has its own landing window: an earlier attempt's (proven not sent, so the lock was released)
    // must not count for this one (adversary c15).
    setUnknownSend(false);
    setStalled(false);
    setSendSettledAt(null);
    setLandingOver(false);
    setWindowOver(false);
    setBalanceBeforeSend(null);
    setPhase("sending");
    setBalanceBeforeSend(await balanceAtPress);
    const deps: SendDeps = {
      buildTransfer: (payment) => buildAnchorTransfer(boot.wallet, payment, kit.rpc),
      // The passkey signature expires at the payment's closeBy (send-guard.ts submit).
      signAndSubmit: (tx) =>
        guard.submit(kit, tx as contract.AssembledTransaction<unknown>).finally(() => {
          setSendSettledAt(Date.now());
        }),
      // The passkey is asked only for the record the person confirmed, while the anchor still waits for it
      // (adversary c23). The poll may have failed all the while the balance was read and the payment built (up to
      // about 30 s), so the record is read again now, and if it cannot be read nothing is sent (adversary c41).
      stillCurrent: async () => {
        // "Start again" pressed meanwhile (adversary c28): nothing to check against.
        if (!txnRef.current) return "The anchor stopped waiting for this payment while Caracal was preparing it, so nothing was sent. Its status is shown below.";
        let now: AnchorTxn;
        try {
          now = await loadTransaction(toml.transferServer, session.token, session.id);
        } catch (e) {
          return `Caracal could not read the anchor's latest record of this withdrawal just before asking for your passkey, so it cannot check the account, memo and quote, and nothing was sent.${e instanceof AnchorError ? ` ${e.message}` : ""} Try again in a moment.`;
        }
        // "Start again" pressed while it was read: this withdrawal is no longer on screen.
        if (!txnRef.current) return "The anchor stopped waiting for this payment while Caracal was preparing it, so nothing was sent. Its status is shown below.";
        txnRef.current = now;
        if (now.id !== latest.id || now.status !== "pending_user_transfer_start") {
          setTxn(now);
          return "The anchor stopped waiting for this payment while Caracal was preparing it, so nothing was sent. Its status is shown below.";
        }
        if (payTo(now) !== seenRef.current) {
          seenRef.current = payTo(now);
          setTxn(now);
          return "The anchor changed the account, memo or quote while Caracal was preparing the payment. Nothing was sent. Check the details above and confirm again.";
        }
        return null;
      },
    };
    let r: Awaited<ReturnType<typeof sendToAnchor>>;
    try {
      r = await sendToAnchor(latest, confirmed, deps);
    } catch (e) {
      console.error("USDC payment:", messageOf(e));
      r = { kind: "unknown", message: "Something went wrong while sending the USDC and Caracal cannot tell whether it left your wallet. The anchor's status below shows whether it arrived. Do not send it again." };
    }
    if (r.kind !== "not-sent" && r.hash) guard.noteHash(r.hash);
    guard.finish(r.kind);
    // A payment that went through is shown only from a balance read past the ledger it landed in (or its closeBy):
    // guard.finish kept that ledger in this browser, or kept the record (Codex cash-out R2); this page waits too.
    if (r.kind === "sent") {
      const after = guard.readPast();
      setGuardBy((g) => later(g, after));
    }
    refreshBalance();
    if (r.kind === "sent") {
      setSentHash(r.hash);
      setSendConfirmed(true);
      setPhase("watching");
    } else if (r.kind === "unknown") {
      // Never sent twice: the sending lock stays, and the anchor's status decides.
      if (r.hash) setSentHash(r.hash);
      setUnknownSend(true);
      setUnknownText(r.message);
      setProblem(r.message);
      setPhase("watching");
    } else {
      sendingFor.current = null;
      setProblem(r.message);
      setPhase("confirm");
    }
  }

  function startAgain() {
    // A withdrawal that was not paid is never reused: the next one starts from a new sign-in.
    closePopup(popupRef.current);
    setSession(null);
    setTxn(null);
    txnRef.current = null;
    seenRef.current = null;
    setConfirmed(null);
    setSentHash(null);
    setUnknownSend(false);
    setSendConfirmed(false);
    setStalled(false);
    setSendSettledAt(null);
    setLandingOver(false);
    setWindowOver(false);
    setProblem(null);
    setPollNote(null);
    setPopupNote(null);
    sendingFor.current = null;
    setPhase("preview");
    refreshBalance();
  }

  const done = txn !== null && FINAL_STATUSES.has(txn.status);
  // The anchor refused this sign-in for status reads: the page can no longer follow the withdrawal, so it offers a new one.
  const lostSession = pollNote !== null && pollNote.startsWith("The anchor no longer accepts");
  // An unknown send with no hash while the anchor still waits for USDC. Once the kit's send has settled, the
  // payment can land only while the relay may still send it (its 60 s deadline from receipt) and the
  // transaction it built is valid (25 s), both started before the send settled: LAND_WINDOW_MS after it,
  // a payment the anchor still has not seen did not arrive, and a new cash-out cannot pay this one twice.
  const unknownWaiting = phase === "watching" && unknownSend && txn?.status === "pending_user_transfer_start";
  const pastLanding = unknownWaiting && landingOver;
  // The advice then compares the balance at the press with the balance "now": it is read again every 30 s while the
  // advice is shown, so "read just now" never stands over an old read (adversary c37).
  useEffect(() => {
    if (!pastLanding) return;
    const t = setInterval(() => void refreshBalance().catch(() => {}), BALANCE_AGAIN_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastLanding]);
  // A send still unsettled LAND_WINDOW_MS after its outcome was called unknown (the page's 5 minute limit) has
  // no bound the page can wait out: it may still be in the passkey prompt. The page then stops promising a new
  // cash-out and says to reload, which ends it (adversary c14).
  useEffect(() => {
    if (!unknownSend || sendSettledAt !== null) return;
    const t = setTimeout(() => setStalled(true), LAND_WINDOW_MS);
    return () => clearTimeout(t);
  }, [unknownSend, sendSettledAt]);
  useEffect(() => {
    if (sendSettledAt === null) return;
    const t = setTimeout(() => setWindowOver(true), Math.max(0, sendSettledAt + LAND_WINDOW_MS - Date.now()));
    return () => clearTimeout(t);
  }, [sendSettledAt]);
  // An earlier payment from this browser that may still land (read on every render, so another tab's or one
  // from before a reload counts). Its ledger is read every few seconds while it holds, so the hold lifts once
  // the network passes the payment's closeBy. It is also read while this tab still holds a payment's lock after
  // the hold has lifted (a kit call that has not settled), and each reading lets go of the lock of a payment the
  // network has passed, so another tab is not refused until that call settles (ported from split adversary s13).
  const hold: Hold = boot.kind === "ready" ? sendHold(boot.wallet, seenLedger) : { held: false };
  // Rendering only reads the record: it never writes or removes it (ported from Codex split R4 #1).
  const seenBy = wallet ? readPastBy(wallet) : null;
  const mustPass = later(guardBy, seenBy);
  const stale = !hold.held && mustPass !== null && !(balanceAt !== null && balanceAt > mustPass);
  // The landing advice compares balances only once the balance on screen was read at a ledger past the payment's
  // closeBy: a node a few ledgers behind may answer after the hold lifts with one from before a late landing, which
  // must not be shown as "read just now" (adversary c39). Until then the page says it is reading it again.
  const adviceReady = pastLanding && !stale;
  const gate = hold.held || stale;
  useEffect(() => {
    if (!wallet || (!hold.held && !holdsSendLock(wallet) && !stale)) return;
    const held = hold.held || stale;
    let gone = false;
    const look = () => {
      if (!held && !holdsSendLock(wallet)) return clearInterval(t);
      const kit = kitRef.current;
      if (!kit) return;
      readLedger(kit.rpc)
        .then((n) => {
          void passLedger(wallet, n);
          if (!gone) setSeenLedger(n);
        })
        .catch(() => !gone && setSeenLedger(null));
    };
    const t = setInterval(look, 5_000);
    look();
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [hold.held, wallet, stale]);
  // The payment can no longer land once the landing window is over AND the network has passed its closeBy
  // (the hold has lifted): only the ledger proves it, and the page never offers what the hold would refuse
  // (adversary c27). The balance is read again then, and the page says so only after that read: the advice to
  // compare balances must not stand over one read before a late landing (adversary c16).
  useEffect(() => {
    if (!windowOver || hold.held || landingOver) return;
    let gone = false;
    void refreshBalance()
      .catch(() => {})
      .then(() => {
        if (!gone) setLandingOver(true);
      });
    return () => {
      gone = true;
    };
  }, [windowOver, hold.held, landingOver]);
  // An unknown payment the anchor has not reported received may still land until the landing window ends.
  // No new cash-out is offered before then, whatever else happened (a lost session, a final status), because
  // a second payment could then pay the anchor twice (adversary c18). Only "completed" and "refunded" prove
  // the anchor received the first one.
  const mayStillLand =
    phase === "watching" && unknownSend && !landingOver && !(txn !== null && (txn.status === "completed" || txn.status === "refunded"));
  // Never while the USDC payment is being sent: starting again then would lose track of it; never while the
  // hold would refuse the new one (adversary c27).
  const canStartAnother = (done || lostSession || pastLanding) && !mayStillLand && phase !== "sending" && !gate;
  // A refusal for an earlier payment is not kept on screen once the network has passed it (adversary c31), nor an
  // unknown send's "may still go through" once the page no longer holds that it may (adversary c32).
  const heldGone = problem !== null && problem === heldText && !hold.held;
  const unknownGone = problem !== null && problem === unknownText && !mayStillLand;
  // Nor the refusal while the balance was being read again, once it has been read past closeBy (adversary c34).
  const staleGone = problem === STALE && !stale;
  // Once the network is past the earlier payment's closeBy, the balance is read again, as of a later ledger.
  useEffect(() => {
    if (!stale || seenLedger === null || mustPass === null || seenLedger <= mustPass) return;
    // One such read at a time: on an RPC slower than the 5 s ledger poll, starting another at each new ledger would
    // supersede the one still running, and no balance would ever be shown (adversary c36).
    const t = setTimeout(() => {
      if (staleRead.current) return;
      staleRead.current = true;
      void refreshBalance()
        .catch(() => {})
        .finally(() => (staleRead.current = false));
    }, 0);
    return () => clearTimeout(t);
  }, [stale, seenLedger, mustPass]);
  const shownProblem = heldGone || staleGone
    ? null
    : unknownGone
      ? txn !== null && (txn.status === "completed" || txn.status === "refunded")
        ? "Caracal could not confirm the USDC payment itself, but the anchor's status below shows it received it."
        : "Caracal could not confirm the USDC payment, and it can no longer go through now. The anchor's status below shows whether it arrived."
      : problem;

  return (
    <main className="main" id="main" tabIndex={-1}>
      <div className="page-head co-head">
        <CashBack />
        <h1 id="title">Cash out</h1>
      </div>
      <div className="co" id="co">
      <div className="co-banner" role="note">
        <Ic id="i-info" />
        <span>{SIMULATION_NOTE}</span>
      </div>

      {boot.kind === "loading" && <p className="muted">Opening your wallet...</p>}
      {boot.kind === "error" && <p className="msg msg-bad">{boot.message}</p>}
      {boot.kind === "no-wallet" && (
        <p className="msg msg-info">
          Caracal has no wallet open for this account on this browser. <a className="link" href="/wallet">Open or create your wallet</a>, then come back.
        </p>
      )}

      {boot.kind === "ready" && (
        <>
          <section className="co-card num">
            <p className="co-fine">
              <span>
                Wallet: <span className="addr addr-box">{boot.wallet}</span>
                <br className="hidden" />
                USDC in the wallet: {balance === null ? "not available right now" : `${fromStroops(balance)} USDC`}
              </span>
            </p>
          </section>
          {infoError && <p className="msg msg-bad">{infoError}</p>}
          {!infoError && !info && <p className="muted small">Reading the anchor&apos;s limits...</p>}

          {info && phase === "preview" && (
            <>
              <section className="iv-hero-wrap co-hero-wrap" aria-label="Summary">
                <CashCat />
                <div className="iv-hero mo-hero spend co-hero" id="hero">
                  <label className="iv-k" htmlFor="co-amt">
                    Amount to cash out, in USDC
                  </label>
                  <div className="co-amt-row">
                    <span className="co-amt-line">
                      <input
                        id="co-amt"
                        className="input money-lg num min-h-16"
                        inputMode="decimal"
                        value={amountText}
                        onChange={(e) => setAmountText(e.target.value)}
                        placeholder="2"
                      />
                    </span>
                  </div>
                  {amountText.trim() !== "" && preview && !preview.ok && (
                    <span className="co-err" role="alert">
                      {preview.reason}
                    </span>
                  )}
                </div>
              </section>
              {preview?.ok && (
                <section className="mo-rcpt co-rcpt num" aria-label="What you get">
                  <div className="rr">
                    <span className="lt">
                      <b>You send</b>
                    </span>
                    <span className="v">{fromStroops(preview.amount)} USDC</span>
                  </div>
                  <div className="rr">
                    <span className="lt">
                      <b>Anchor fee</b>
                    </span>
                    <span className="v">{preview.fee === null ? "Quoted by the anchor in its form" : `${fromStroops(preview.fee)} USDC`}</span>
                  </div>
                  <div className="rr rt">
                    <span className="lt">
                      <b>Arrives</b>
                    </span>
                    <span className="v">{preview.arrives === null ? "Shown after the anchor quotes its fee" : `${fromStroops(preview.arrives)} USDC`}</span>
                  </div>
                </section>
              )}
              {hold.held && <p className="msg msg-unsure">{holdText(hold)}</p>}
              {hold.held && hold.reason === "unknown-expiry" && (
                <button className="btn btn-outline btn-sm sl self-start" onClick={checkedBalance}>
                  I have checked my balance
                </button>
              )}
              {stale && problem !== STALE && <p className="msg msg-unsure">{STALE}</p>}
              <div className="co-cta">
                <button className="btn btn-green sl" disabled={!preview?.ok || gate} onClick={start}>
                  Continue to the anchor
                </button>
                <p className="co-fine c">
                  Next, your passkey signs you in to the anchor (it cannot move money), then the anchor&apos;s own form opens in a pop-up. Nothing is sent from your wallet until you confirm the anchor&apos;s quote here.
                </p>
              </div>
            </>
          )}

          {phase === "starting" && <p className="msg msg-info">Signing in to the anchor with your passkey...</p>}

          {phase === "form" && session && !done && !lostSession && (
            <section className="co-card">
              <div className="msg msg-info">
              <p>Finish the anchor&apos;s form in the pop-up window. This page moves on by itself when the anchor is ready for your USDC.</p>
              </div>
              <div className="msg msg-unsure empty:hidden">
              {popupNote === "blocked" && <p>Your browser blocked the pop-up.</p>}
              {popupNote === "closed" && <p>The pop-up was closed before the anchor&apos;s form could open in it.</p>}
              </div>
              <p className="co-fine c flex flex-col items-center gap-2 text-center">
                <a className="btn btn-outline sl" href={session.url} target="_blank" rel="noopener noreferrer">
                  Open the anchor&apos;s form
                </a>{" "}
                if you closed the pop-up.
              </p>
            </section>
          )}

          {(phase === "confirm" || phase === "sending") && txn && (
            <section className="co-card">
              <div className="mo-rcpt co-rcpt num">
                <div className="rr">
                  <span className="lt">
                    <b>The anchor wants</b>
                  </span>
                  <span className="v">{txn.amountIn ?? "?"} {assetLabel(txn.amountInAsset)}</span>
                </div>
                <div className="rr">
                  <span className="lt">
                    <b>Anchor fee</b>
                  </span>
                  <span className="v">{txn.feeTotal === null ? "not stated" : `${txn.feeTotal} ${assetLabel(txn.feeAsset)}`}</span>
                </div>
                <div className="rr rt">
                  <span className="lt">
                    <b>Arrives ({payoutUnit(txn.amountOutAsset)})</b>
                  </span>
                  <span className="v">{txn.amountOut ?? "not stated"} (simulated)</span>
                </div>
                <div className="rr co-addr">
                  <span className="lt">
                    <b>Pay to account</b>
                  </span>
                  <span className="v addr addr-box">{txn.withdrawAnchorAccount ?? "not stated"}</span>
                </div>
                <div className="rr">
                  <span className="lt">
                    <b>Memo ({txn.withdrawMemoType ?? "none"})</b>
                  </span>
                  <span className="v addr">{txn.withdrawMemo ?? "not stated"}</span>
                </div>
              </div>
              {phase !== "sending" && !paidInUsdc(txn) ? (
                // paymentFor refuses any other asset, so no Send is offered for one.
                <p className="msg msg-bad">The anchor asks to be paid in {txn.amountInAsset}, not Circle testnet USDC, so Caracal cannot pay this cash-out, and this page sent nothing. Start again for a new one.</p>
              ) : phase !== "sending" && lostSession ? (
                // The anchor refused this session: its latest record cannot be read, so this one is not paid (adversary c13).
                <p className="msg msg-bad">The anchor no longer lets Caracal follow this withdrawal, so Caracal cannot see its latest terms and does not offer to pay it. Nothing was sent. Start another cash-out.</p>
              ) : phase !== "sending" && txn.status === "pending_user_transfer_start" && unpayable(txn, confirmed) !== null ? (
                // The anchor asks for a payment Send would refuse (a memo a smart wallet cannot carry, or another
                // amount than the one confirmed): no Send is offered, only the reason (adversary c12, as c8 for an asset).
                <p className="msg msg-bad">{unpayable(txn, confirmed)}</p>
              ) : txn.status === "pending_user_transfer_start" || phase === "sending" ? (
                <>
                  {/* An earlier payment (another tab's, or before a reload) may still land: Send would be refused, so it
                      is not offered while the hold holds, and the hold is shown here too (adversary c32). */}
                  {phase === "confirm" && hold.held && <p className="msg msg-unsure">{holdText(hold)}</p>}
                  {phase === "confirm" && hold.held && hold.reason === "unknown-expiry" && (
                    <button className="btn btn-outline btn-sm sl self-start" onClick={checkedBalance}>
                      I have checked my balance
                    </button>
                  )}
                  {phase === "confirm" && stale && problem !== STALE && <p className="msg msg-unsure">{STALE}</p>}
                  <button className="btn btn-green sl" disabled={phase === "sending" || gate} onClick={send}>
                    {phase === "sending" ? "Waiting for your passkey..." : `Send ${txn.amountIn ?? ""} USDC to the anchor`}
                  </button>
                </>
              ) : session && (FORM_STATUSES.has(txn.status) || txn.status === "incomplete") ? (
                // The anchor went back to its form (adversary c10): the form is the way forward, and once the anchor
                // takes a payment again, Send is offered here again.
                <>
                  <p className="msg msg-bad">The anchor no longer takes a payment for this cash-out, and this page sent none. {statusText(txn)} When the anchor is ready for your USDC again, this page offers to send it.</p>
                  <a className="btn btn-outline sl" href={session.url} target="_blank" rel="noopener noreferrer">
                    Open the anchor&apos;s form
                  </a>
                </>
              ) : (
                <p className="msg msg-bad">The anchor no longer takes a payment for this cash-out, and this page sent none. {statusText(txn)} Start again for a new one.</p>
              )}
              <p className="co-fine">Caracal pays the network fee. Your passkey confirms this one payment.</p>
              {phase === "confirm" && (
                <button className="btn btn-outline sl" onClick={startAgain}>
                  Start again
                </button>
              )}
            </section>
          )}

          {shownProblem && <p className={phase === "watching" ? "msg msg-unsure" : "msg msg-bad"}>{shownProblem}</p>}

          {txn && (phase === "watching" || done) && (
            <section className="co-card">
              <p className={txn.status === "completed" ? "font-semibold" : ""}>{statusText(txn, sendConfirmed)}</p>
              {sentHash && (
                <a className="addr link" href={explorerLink("tx", sentHash)} target="_blank" rel="noopener noreferrer">
                  USDC payment on Stellar: {sentHash}
                </a>
              )}
              <p className="addr muted">Anchor transaction id: {txn.id}</p>
              {txn.status === "completed" && txn.amountOut && <p>The anchor recorded {txn.amountOut} as paid out (simulated).</p>}
            </section>
          )}
          {txn && phase === "watching" && !done && session && FORM_STATUSES.has(txn.status) && (
            <a className="btn btn-outline sl" href={session.url} target="_blank" rel="noopener noreferrer">
              Open the anchor&apos;s form
            </a>
          )}
          {txn && phase === "watching" && !done && !FORM_STATUSES.has(txn.status) && !WAIT_STATUSES.has(txn.status) && (
            <p className="msg msg-unsure">
              {session && txn.status === "incomplete"
                ? "The anchor still shows its form as unfinished. Open the form to finish it. This page sends no second payment."
                : "Caracal does not know what to do with this status. Check with the anchor using the transaction id above. This page sends no second payment."}
            </p>
          )}
          {txn && phase === "watching" && !done && session && txn.status === "incomplete" && (
            <a className="btn btn-outline sl" href={session.url} target="_blank" rel="noopener noreferrer">
              Open the anchor&apos;s form
            </a>
          )}
          {unknownWaiting && (
            <p className="msg msg-unsure">
              {adviceReady
                ? `${
                    lostSession
                      ? "Caracal can no longer read the anchor's status"
                      : "The anchor still has not received the USDC"
                  }, and the payment can no longer reach the network. ${
                    balanceBeforeSend !== null && balance !== null
                      ? `Your USDC balance was ${fromStroops(balanceBeforeSend)} USDC when you pressed Send and is ${fromStroops(balance)} USDC now (read just now). `
                      : "Caracal could not read your USDC balance just now, so check your wallet's history first. "
                  }If it did not drop and no other USDC came in meanwhile, the payment did not go through and you can start another cash-out. If it dropped, or other USDC came in, check your wallet's history first, and ask the anchor about a payment it did not record with the transaction id.`
                : pastLanding
                  ? `${
                      lostSession ? "Caracal can no longer read the anchor's status" : "The anchor still has not received the USDC"
                    }, and the payment can no longer reach the network. Caracal is reading your USDC balance again, as of a later ledger, before it compares it with the balance when you pressed Send.`
                  : stalled && sendSettledAt === null
                  ? "The payment has still not finished sending, so Caracal cannot tell when it stops being able to land. Reload this page, which stops it, then wait two minutes and check your USDC balance above before starting another cash-out."
                  : "The payment can still reach the network for a short while. If the anchor still has not received it then, this page offers to start another cash-out. If the page stops changing, reload it and check your USDC balance before starting again."}
            </p>
          )}
          {mayStillLand && !unknownWaiting && (done || lostSession) && (
            <p className="msg msg-unsure">
              {stalled && sendSettledAt === null
                ? "The USDC payment has still not finished sending, so Caracal cannot tell when it stops being able to land. Reload this page, which stops it, then wait two minutes and check your USDC balance above before starting another cash-out."
                : "Caracal could not confirm the USDC payment, and it can still reach the network for a short while. This page offers to start another cash-out once it no longer can."}
            </p>
          )}
          {pollNote && <p className="msg msg-unsure">{pollNote}</p>}
          {canStartAnother && (
            <button
              className="btn btn-outline sl"
              onClick={startAgain}
            >
              Start another cash-out
            </button>
          )}
        </>
      )}

      <section className="co-card co-stamp">
        <div className="co-row">
          <span className="lic t-brown">
            <Ic id="i-stamp" />
          </span>
          <span className="lt">
            <span>
              {STAMP_DUTY_NOTE.text} <span>Source: {STAMP_DUTY_NOTE.source}</span>
            </span>
          </span>
        </div>
      </section>
      </div>
    </main>
  );
}
