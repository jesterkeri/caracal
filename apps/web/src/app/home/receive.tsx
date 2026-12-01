"use client";

// Home's "Receive money" (Joshua, 1 Dec): one button that offers the ways to be paid, drawn as the design's sheets are
// (design/site/invoices.html #sheet-new: a plain head with its close, a grouped card, one green action, fine print).
// An invoice's pay link is the way that is split into Tax, Goal and Spend. The wallet address is offered too, with what
// it does not do yet: money sent straight to it is not split, not shown in Money and not counted by the Tax estimate (the
// same claim as Profile, adversary d26). Asking what such money was for is the next step, not in this build.
// Its own component so Home's hooks stay as they are. /home#receive opens it (the + menu's Receive money).

import "./receive.css";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Ic, Shape } from "@/components/design/parts";
import { Sheet } from "@/components/ui";

export const RECEIVE_HASH = "#receive";

/** Moved on each time the sheet closes: a copy reports its result only in the opening it was made in (adversary zb2). */
const openings = { n: 0 };

/** `wallet`: the signed-in person's wallet, "checking" while Home is still finding it, null when there is none. */
export function ReceiveMoney({
  wallet,
}: {
  wallet: string | "checking" | null;
}) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== RECEIVE_HASH) return;
      // A copy answered after the sheet was closed never shows as this opening's result.
      setSaid(null);
      setOpen(true);
    };
    queueMicrotask(onHash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const close = () => {
    openings.n += 1;
    setOpen(false);
    setSaid(null);
    if (window.location.hash === RECEIVE_HASH)
      history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
  };
  const address = wallet !== null && wallet !== "checking" ? wallet : null;
  const copy = () => {
    if (!address) return;
    const mine = openings.n;
    const say = (t: string) => mine === openings.n && setSaid(t);
    const failed = () => say("Could not copy. Select the address above instead.");
    try {
      const p = navigator.clipboard?.writeText(address);
      if (!p) return failed();
      p.then(() => say("Address copied."), failed);
    } catch {
      failed();
    }
  };
  return (
    <>
      <button
        className="btn btn-primary sl"
        type="button"
        onClick={() => {
          setSaid(null);
          setOpen(true);
        }}
      >
        <Ic id="i-invoice" />
        Receive money
      </button>
      {/* Drawn in the body, not where the button is: below 1024 px Home hides its header actions, and a dialog inside a
          hidden parent is never shown while the page behind it goes inert (adversary w2). Open only in the browser. */}
      {open &&
        createPortal(
          <Sheet open={open} onClose={close} labelledBy="rcv-title">
            <div className="rcv">
              <div className="rcv-head">
                <h2 id="rcv-title">Receive money</h2>
                <button
                  className="ib sl rcv-x"
                  type="button"
                  aria-label="Close"
                  onClick={close}
                >
                  <Ic id="i-x" />
                </button>
              </div>

              <a className="rcv-tile sl" href="/invoices#new">
                <Shape shape="s-clover4" icon="i-invoice" />
                <span className="rcv-tt">
                  <b>Send an invoice</b>
                  <span>
                    A pay link for one amount. When it is paid, the money is
                    split into Tax, Goal and Spend.
                  </span>
                </span>
                <Ic id="i-chev" />
              </a>

              <p className="rcv-or" aria-hidden="true">
                or share your address
              </p>

              <div className="rcv-card">
                <span className="rcv-k">Your wallet address</span>
                {address ? (
                  <span className="num rcv-wa">
                    {/* Spaced by CSS, not by space characters, so a selected copy is the address itself (as Profile) */}
                    {address.match(/.{1,4}/g)!.map((g, i) => (
                      <span key={i} className="rcv-g">
                        {g}
                      </span>
                    ))}
                  </span>
                ) : wallet === "checking" ? (
                  <span className="rcv-none">Finding your wallet...</span>
                ) : (
                  <span className="rcv-none">
                    Connect your wallet on{" "}
                    <a className="link" href="/wallet">
                      your wallet page
                    </a>{" "}
                    to see its address.
                  </span>
                )}
              </div>

              {address && (
                <button
                  className="btn btn-green sl rcv-copy"
                  type="button"
                  onClick={copy}
                >
                  <Ic id="i-copy" />
                  {said === "Address copied." ? "Copied" : "Copy address"}
                </button>
              )}
              {said && said !== "Address copied." && (
                <p className="rcv-fine rcv-said" role="status">
                  {said}
                </p>
              )}
              {said === "Address copied." && (
                <p className="sr-only" role="status">
                  {said}
                </p>
              )}
              {/* Cash out reads and sends this wallet's own USDC balance (cashout/page.tsx), so that is where such money is. */}
              <p className="rcv-fine">
                USDC on Stellar testnet. Money sent straight to this address
                stays in your wallet and you can cash it out, but it is not
                split, not shown in Money and not counted in your tax estimate
                yet.
              </p>
            </div>
          </Sheet>,
          document.body,
        )}
    </>
  );
}
