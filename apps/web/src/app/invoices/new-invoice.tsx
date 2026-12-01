"use client";

// The "New invoice" button and its sheet (design/site/invoices.html #sheet-new). Display only: the form, its fields and its
// submit handler are the page's own and arrive as `children`; this holds only whether the sheet is open. The sheet stays
// open while the passkey and the network answer, shows the page's busy line and notice, and closes itself once the
// invoice is opened (a "good" notice); any other outcome leaves it open with the message and the details still in it.

import { useEffect, useState, type ReactNode } from "react";
import { Ic } from "@/components/design/parts";
import { Sheet } from "@/components/ui";

export function NewInvoice({ busy, notice, noticeClass, tone, children }: { busy: string | null; notice: string | null; noticeClass: string; tone: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Set when this sheet's form is sent: the first answer after it decides whether the sheet closes.
  const [sent, setSent] = useState(false);
  // Home's Receive money links here as /invoices#new: the sheet opens on arrival.
  useEffect(() => {
    queueMicrotask(() => window.location.hash === "#new" && setOpen(true));
  }, []);
  if (sent && busy === null && notice !== null) {
    setSent(false);
    if (tone === "good") setOpen(false);
  }
  return (
    <>
      <button className="btn btn-green sl iv-new" type="button" onClick={() => setOpen(true)}>
        <Ic id="i-plus" />
        New invoice
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setSent(false);
          setOpen(false);
        }}
        labelledBy="new-title"
      >
        <div
          className="iv-sheet"
          onSubmitCapture={() => {
            setSent(true);
          }}
        >
          <button
            className="ib sl iv-x"
            type="button"
            aria-label="Close"
            onClick={() => {
              setSent(false);
              setOpen(false);
            }}
          >
            <Ic id="i-x" />
          </button>
          {children}
        </div>
        {busy && <p className="small muted iv-sheet-note">{busy}</p>}
        {notice && <p className={`${noticeClass} iv-sheet-note`}>{notice}</p>}
      </Sheet>
    </>
  );
}
