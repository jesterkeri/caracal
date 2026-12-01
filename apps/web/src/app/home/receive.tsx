"use client";

// Home's "Receive money" (Joshua, 1 Dec): one button that offers the ways to be paid. An invoice's pay link is the way
// that is split into Tax, Goal and Spend. The wallet address is offered too, with what it does not do yet: money sent
// straight to it is not split, not shown in Money and not counted by the Tax estimate (the same words as Profile,
// adversary d26). Asking what such money was for and splitting it is the next step, not in this build.
// Its own component so Home's hooks stay as they are. /home#receive opens it (the + menu's Receive money).

import { useEffect, useState } from "react";
import { Ic } from "@/components/design/parts";
import { Sheet } from "@/components/ui";

export const RECEIVE_HASH = "#receive";

export function ReceiveMoney({ wallet }: { wallet: string | null }) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    const onHash = () => window.location.hash === RECEIVE_HASH && setOpen(true);
    queueMicrotask(onHash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const close = () => {
    setOpen(false);
    setSaid(null);
    if (window.location.hash === RECEIVE_HASH) history.replaceState(null, "", window.location.pathname + window.location.search);
  };
  const copy = () => {
    if (!wallet) return;
    const failed = () => setSaid("Could not copy. Select the address above instead.");
    try {
      const p = navigator.clipboard?.writeText(wallet);
      if (!p) return failed();
      p.then(() => setSaid("Wallet address copied."), failed);
    } catch {
      failed();
    }
  };
  return (
    <>
      <button className="btn btn-primary sl" type="button" onClick={() => setOpen(true)}>
        <Ic id="i-invoice" />
        Receive money
      </button>
      <Sheet open={open} onClose={close} title="Receive money">
        <div className="rcv">
          <a className="rcv-opt sl" href="/invoices#new">
            <span className="rcv-ic" aria-hidden="true">
              <Ic id="i-invoice" />
            </span>
            <span className="rcv-t">
              <b>Send an invoice</b>
              <small>A pay link for one amount. What is paid through it is split into Tax, Goal and Spend.</small>
            </span>
          </a>
          <div className="rcv-opt rcv-addr">
            <span className="rcv-ic" aria-hidden="true">
              <Ic id="i-wallet" />
            </span>
            <span className="rcv-t">
              <b>Your wallet address</b>
              {wallet ? (
                <>
                  <span className="num rcv-wa">{wallet}</span>
                  <small>USDC on Stellar testnet. Money sent straight to this address is not split, not shown in Money and not counted in your tax estimate yet.</small>
                  <button className="btn btn-outline btn-sm sl rcv-copy" type="button" onClick={copy}>
                    <Ic id="i-copy" />
                    Copy address
                  </button>
                  {said && (
                    <small className="rcv-said" role="status">
                      {said}
                    </small>
                  )}
                </>
              ) : (
                <small>
                  Connect your wallet on <a className="link" href="/wallet">your wallet page</a> to see its address.
                </small>
              )}
            </span>
          </div>
        </div>
      </Sheet>
    </>
  );
}
